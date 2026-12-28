/**
 * langbuildX — Dynamic Pattern-Based Compiler & JS Transpiler
 * Zero hardcoded language keywords: compiles strictly from active IR JSON.
 * Supports Unicode keywords/scripts (Devanagari, Bengali, Spanish, emojis),
 * string-literal-safe operator replacement with Unicode boundary lookarounds,
 * both "indent" and "end_keyword" block styles, source-line mapping, and
 * __step(line) infinite-loop guard injection.
 */

const OPERATOR_TO_JS = Object.freeze({
  "+": "+",
  "-": "-",
  "*": "*",
  "/": "/",
  "==": "===",
  "!=": "!==",
  ">": ">",
  "<": "<",
  and: "&&",
  or: "||",
});

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isWordCharStart(ch) {
  return /[\p{L}\p{N}_]/u.test(ch);
}

const SLOT_PATTERN_SOURCE = "\\{([a-zA-Z_][a-zA-Z0-9_]*)\\}";
const MAX_MACRO_DEPTH = 8;

/**
 * Extract ordered {slot} placeholder names from a rule pattern string.
 * Example: extractRuleSlots("say {value}") -> ["value"]
 */
export function extractRuleSlots(pattern) {
  if (typeof pattern !== "string") return [];
  const slotNames = [];
  const slotRe = new RegExp(SLOT_PATTERN_SOURCE, "g");
  let match;
  while ((match = slotRe.exec(pattern)) !== null) {
    slotNames.push(match[1]);
  }
  return slotNames;
}

/**
 * Return the first present slot value matching any of the given alias names.
 */
function getSlot(slots, ...names) {
  if (!slots) return "";
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(slots, name) && slots[name] !== undefined && slots[name] !== null) {
      return slots[name];
    }
  }
  return "";
}

/**
 * Heuristic check for whether a MACRO template is direct JavaScript runtime code
 * (vs. source-level syntax that should be compiled recursively through IR rules).
 */
function looksLikeJsMacroTemplate(template) {
  const trimmed = String(template ?? "").trim();
  if (!trimmed) return false;
  return (
    /\b(__print|__step|__canvas\.|__line\s*=|Math\.)/.test(trimmed) ||
    (/^(let|const|var|if|for|while|return)\b/.test(trimmed) && /[;{}]/.test(trimmed)) ||
    (/^[a-zA-Z_$][a-zA-Z0-9_$]*\s*\(/.test(trimmed) && trimmed.endsWith(";"))
  );
}

/**
 * Parse a rule pattern like "circle {x} {y} {r} {color}" into an alternating
 * list of literal and slot tokens.
 */
function tokenizeRulePattern(pattern) {
  const tokens = [];
  const slotRe = new RegExp(SLOT_PATTERN_SOURCE, "g");
  let lastIndex = 0;
  let match;

  while ((match = slotRe.exec(pattern)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "literal", text: pattern.slice(lastIndex, match.index) });
    }
    tokens.push({ type: "slot", name: match[1] });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < pattern.length) {
    tokens.push({ type: "literal", text: pattern.slice(lastIndex) });
  }

  return tokens;
}

/**
 * Compile a literal segment to a sticky Unicode RegExp (collapsing whitespace to \s+).
 */
function compileLiteralRegex(literal, caseSensitive) {
  const source = escapeRegExp(literal).replace(/\s+/g, "\\s+");
  return new RegExp(source, caseSensitive ? "uy" : "iuy");
}

const IDENT_STICKY_RE = /[\p{L}\p{M}_][\p{L}\p{M}\p{N}_]*/uy;

/**
 * Match a trimmed line against a rule pattern using balanced-delimiter scanning
 * for (...), [...], {...}, and quoted string literals ("...", '...').
 * Returns a slots object { [slotName]: string } on match, or null on mismatch.
 */
export function matchPatternBalanced(line, pattern, caseSensitive = false) {
  if (typeof line !== "string" || typeof pattern !== "string") return null;
  const trimmed = line.trim();
  const tokens = tokenizeRulePattern(pattern.trim());
  if (tokens.length === 0) return trimmed.length === 0 ? {} : null;

  const prepared = tokens.map((tok) =>
    tok.type === "literal"
      ? { type: "literal", text: tok.text, regex: compileLiteralRegex(tok.text, caseSensitive) }
      : tok
  );

  const matchFrom = (ti, pos) => {
    if (ti === prepared.length) {
      return pos === trimmed.length ? {} : null;
    }

    const tok = prepared[ti];

    if (tok.type === "literal") {
      tok.regex.lastIndex = pos;
      const m = tok.regex.exec(trimmed);
      if (!m) return null;
      return matchFrom(ti + 1, pos + m[0].length);
    }

    // Slot token
    const isLast = ti === prepared.length - 1;
    const isNameSlot = tok.name === "name";

    if (isNameSlot) {
      IDENT_STICKY_RE.lastIndex = pos;
      const m = IDENT_STICKY_RE.exec(trimmed);
      if (!m) return null;
      const rest = matchFrom(ti + 1, pos + m[0].length);
      if (!rest) return null;
      return { [tok.name]: m[0].trim(), ...rest };
    }

    if (isLast) {
      const value = trimmed.slice(pos).trim();
      if (!value) return null;
      return { [tok.name]: value };
    }

    // Walk forward tracking balanced delimiters and string literals.
    const nextTok = prepared[ti + 1];
    let parenDepth = 0;
    let bracketDepth = 0;
    let braceDepth = 0;
    let inQuote = null;

    for (let i = pos; i < trimmed.length; i++) {
      if (i > pos && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && !inQuote) {
        let canTry = true;
        if (nextTok && nextTok.type === "literal") {
          nextTok.regex.lastIndex = i;
          canTry = nextTok.regex.test(trimmed);
        }
        if (canTry) {
          const candidate = trimmed.slice(pos, i).trim();
          if (candidate.length > 0) {
            const rest = matchFrom(ti + 1, i);
            if (rest) {
              return { [tok.name]: candidate, ...rest };
            }
          }
        }
      }

      const ch = trimmed[i];
      if (inQuote) {
        if (ch === "\\" && i + 1 < trimmed.length) {
          i += 1;
        } else if (ch === inQuote) {
          inQuote = null;
        }
        continue;
      }

      if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === "(") {
        parenDepth += 1;
      } else if (ch === ")" && parenDepth > 0) {
        parenDepth -= 1;
      } else if (ch === "[") {
        bracketDepth += 1;
      } else if (ch === "]" && bracketDepth > 0) {
        bracketDepth -= 1;
      } else if (ch === "{") {
        braceDepth += 1;
      } else if (ch === "}" && braceDepth > 0) {
        braceDepth -= 1;
      }
    }

    return null;
  };

  return matchFrom(0, 0);
}

/**
 * Split a raw expression into alternating string-literal tokens and non-string code tokens.
 * Properly handles escaped quotes inside "..." and '...'.
 */
function splitStringLiterals(input) {
  const segments = [];
  let current = "";
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (ch === '"' || ch === "'") {
      if (current) {
        segments.push({ isString: false, text: current });
        current = "";
      }
      const quote = ch;
      let str = ch;
      i++;
      while (i < input.length) {
        const c = input[i];
        str += c;
        if (c === "\\" && i + 1 < input.length) {
          i++;
          str += input[i];
        } else if (c === quote) {
          i++;
          break;
        }
        i++;
      }
      segments.push({ isString: true, text: str });
    } else {
      current += ch;
      i++;
    }
  }

  if (current) {
    segments.push({ isString: false, text: current });
  }
  return segments;
}

/**
 * Build sorted operator replacement entries (longest phrase first so multi-word
 * operators like "greater than" or "divided by" match before shorter ones).
 */
function buildOperatorReplacements(operators, caseSensitive) {
  if (!operators || typeof operators !== "object") return [];

  const entries = [];
  for (const [canonical, customToken] of Object.entries(operators)) {
    const jsOp = OPERATOR_TO_JS[canonical];
    if (!jsOp || typeof customToken !== "string" || !customToken.trim()) continue;
    const token = customToken.trim();

    // Avoid redundant replacement when token is already identical to JS operator
    if (token === jsOp) continue;

    const firstChar = [...token][0];
    const lastChar = [...token][token.length - 1];
    const escaped = escapeRegExp(token).replace(/\s+/g, "\\s+");

    // Use Unicode boundary lookarounds with the `u` flag so identifiers like
    // `score` (contains "or") or `handle` (contains "and") are never corrupted.
    const prefix = isWordCharStart(firstChar) ? "(?<![\\p{L}\\p{N}_])" : "";
    const suffix = isWordCharStart(lastChar) ? "(?![\\p{L}\\p{N}_])" : "";
    const flags = caseSensitive ? "gu" : "giu";

    entries.push({
      length: token.length,
      regex: new RegExp(`${prefix}${escaped}${suffix}`, flags),
      jsOp,
    });
  }

  // Match longer tokens first (e.g. "is not" before "is", "divided by" before "by")
  entries.sort((a, b) => b.length - a.length);
  return entries;
}

/**
 * Transform an expression string:
 * 1. Keep string literals completely untouched.
 * 2. Replace all declared variable references (both ASCII and Unicode) with
 *    __env["varName"] using Unicode boundary lookarounds (including \. in the
 *    prefix lookbehind so property accesses like obj.score are not rewritten).
 *    Uses temporary private-use placeholders so custom operator replacement
 *    never corrupts quoted variable keys inside __env["..."].
 * 3. Replace custom operators using Unicode boundary lookarounds (`u` flag).
 */
function transformExpression(rawExpr, opReplacements, declaredVars) {
  const segments = splitStringLiterals(rawExpr.trim());

  // Precompute declared variable names (longest first)
  const varNames = [...declaredVars].sort((a, b) => b.length - a.length);
  const placeholders = [];

  return segments
    .map((seg) => {
      if (seg.isString) return seg.text;
      let text = seg.text;

      // Step 1: Isolate declared variable references with private-use placeholders
      for (const orig of varNames) {
        const re = new RegExp(
          `(?<![\\p{L}\\p{M}\\p{N}_\\.])${escapeRegExp(orig)}(?![\\p{L}\\p{M}\\p{N}_])`,
          "gu"
        );
        if (re.test(text)) {
          const token = `\uE000${placeholders.length}\uE001`;
          placeholders.push({ token, target: `__env[${JSON.stringify(orig)}]` });
          re.lastIndex = 0;
          text = text.replace(re, token);
        }
      }

      // Step 2: Replace custom operators with canonical JS operators
      for (const entry of opReplacements) {
        text = text.replace(entry.regex, ` ${entry.jsOp} `);
      }

      // Step 3: Restore __env["..."] references
      for (const { token, target } of placeholders) {
        text = text.replaceAll(token, target);
      }

      // Collapse double whitespace introduced by operator padding while keeping single spaces
      return text.replace(/\s{2,}/g, " ").trim();
    })
    .join(" ")
    .replace(/\s+([,)\]])/g, "$1")
    .replace(/([(\[])\s+/g, "$1")
    .trim();
}

/**
 * Pick a helpful example rule matching the user's active IR when reporting an unrecognized line.
 */
function pickSuggestion(rawLine, rules) {
  if (!Array.isArray(rules) || rules.length === 0) {
    return "Try adding a rule in your Language JSON to teach langbuildX this command.";
  }

  const lower = rawLine.trim().toLowerCase();
  const firstToken = lower.split(/\s+/)[0] || "";

  // Try matching a rule whose pattern shares a prefix/keyword hint
  let best = null;
  for (const r of rules) {
    if (!r.pattern) continue;
    const pFirst = r.pattern.trim().toLowerCase().split(/\s+/)[0] || "";
    if (pFirst && firstToken && (pFirst.startsWith(firstToken) || firstToken.startsWith(pFirst))) {
      best = r;
      break;
    }
  }

  if (!best) {
    best = rules.find((r) => r.example) || rules[0];
  }

  const sample = best.example || best.pattern;
  return `Try writing something like: ${sample}`;
}

/**
 * Normalize leading indentation width (tabs count as 2 spaces).
 */
function getIndentWidth(line) {
  let width = 0;
  for (const ch of line) {
    if (ch === " ") width += 1;
    else if (ch === "\t") width += 2;
    else break;
  }
  return width;
}

/**
 * Compile source code strictly from the active IR object.
 * Returns:
 *   {
 *     ok: boolean,
 *     code: string,
 *     lineMap: Record<number, number>, // generated JS 1-based line -> source 1-based line
 *     error: null | { line: number, message: string, raw: string, suggestion: string }
 *   }
 */
export function compile(source, ir) {
  if (!ir || !ir.meta || !Array.isArray(ir.rules)) {
    return {
      ok: false,
      code: "",
      lineMap: {},
      error: {
        line: 1,
        message: "Active language definition (IR) is missing or invalid.",
        raw: "",
        suggestion: "Select a preset or restore a valid Language JSON.",
      },
    };
  }

  const caseSensitive = Boolean(ir.meta.caseSensitive);
  const commentPrefix = typeof ir.meta.commentPrefix === "string" ? ir.meta.commentPrefix.trim() : "";
  const blockStyle = ir.meta.blockStyle === "end_keyword" ? "end_keyword" : "indent";
  const endKeyword = typeof ir.meta.endKeyword === "string" ? ir.meta.endKeyword.trim() : "";

  const compiledRules = ir.rules
    .filter((r) => r && r.action && r.pattern)
    .map((rule) => ({
      rule,
      pattern: rule.pattern.trim(),
    }));

  const opReplacements = buildOperatorReplacements(ir.operators, caseSensitive);
  const declaredVars = new Set();

  const endKeywordRegex =
    blockStyle === "end_keyword" && endKeyword
      ? new RegExp(`^${escapeRegExp(endKeyword)}$`, caseSensitive ? "u" : "iu")
      : null;

  const lines = String(source ?? "").replace(/\r\n/g, "\n").split("\n");

  const jsLines = [];
  const lineMap = {};
  const emit = (text, srcLine) => {
    jsLines.push(text);
    if (srcLine) {
      lineMap[jsLines.length] = srcLine;
    }
  };

  // Emit scoped program environment once at top of generated JS so variables
  // assigned inside IF/ELSE/REPEAT_N/WHILE blocks remain accessible afterward
  // without collisions with JS reserved words or prototype properties.
  emit("const __env = Object.create(null);");

  // Block stack entries:
  // - indent mode: { kind: "IF" | "ELSE" | "REPEAT_N" | "WHILE", indent: number }
  // - end_keyword mode: { kind: "IF" | "ELSE" | "REPEAT_N" | "WHILE" }
  const blockStack = [];
  let repeatCounter = 0;

  const fail = (line, message, raw, suggestion) => ({
    ok: false,
    code: jsLines.join("\n"),
    lineMap,
    error: {
      line,
      message,
      raw: raw ?? "",
      suggestion: suggestion || pickSuggestion(raw ?? "", ir.rules),
    },
  });

  const pad = () => "  ".repeat(blockStack.length);

  const compileLine = (rawLine, srcLine, macroDepth = 0, stackFloor = 0, isMacroLine = false) => {
    const trimmed = rawLine.trim();

    // Skip blank lines and comments
    if (!trimmed) return null;
    if (commentPrefix && trimmed.startsWith(commentPrefix)) return null;

    if (macroDepth > MAX_MACRO_DEPTH) {
      return fail(
        srcLine,
        `Macro expansion exceeded the maximum depth of ${MAX_MACRO_DEPTH} on line ${srcLine} (possible self-referential macro).`,
        trimmed,
        "Check your MACRO rule templates to make sure a macro doesn't expand back to itself."
      );
    }

    const indent = getIndentWidth(rawLine);

    // Handle explicit end_keyword closing
    if (endKeywordRegex && endKeywordRegex.test(trimmed)) {
      if (blockStack.length === 0) {
        return fail(
          srcLine,
          `I found "${trimmed}" on line ${srcLine}, but there is no open block to close.`,
          trimmed,
          `Remove the extra "${endKeyword}" or open a block first.`
        );
      }
      blockStack.pop();
      emit(`${pad()}}`, srcLine);
      return null;
    }

    // Match line against ordered IR rules using balanced-delimiter scanning
    let matched = null;
    for (const entry of compiledRules) {
      const slots = matchPatternBalanced(trimmed, entry.pattern, caseSensitive);
      if (slots) {
        matched = { rule: entry.rule, slots };
        break;
      }
    }

    if (!matched) {
      return fail(
        srcLine,
        `I didn't recognize line ${srcLine}: "${trimmed}".`,
        trimmed
      );
    }

    const { rule, slots } = matched;

    // Handle indentation-based block closing BEFORE emitting the new line
    if (blockStyle === "indent") {
      if (rule.action === "ELSE") {
        // Close any inner blocks strictly deeper than this ELSE (respecting macro stackFloor)
        while (blockStack.length > stackFloor && blockStack[blockStack.length - 1].indent > indent) {
          blockStack.pop();
          emit(`${pad()}}`, srcLine);
        }
        // Keep ELSE at the same depth as its matching IF
        if (blockStack.length === 0 || blockStack[blockStack.length - 1].kind !== "IF") {
          return fail(
            srcLine,
            `I saw "${trimmed}" on line ${srcLine}, but there is no matching IF block right above it.`,
            trimmed,
            pickSuggestion("if", ir.rules)
          );
        }
        const ifFrame = blockStack.pop();
        emit(`${pad()}} else {`, srcLine);
        blockStack.push({ kind: "ELSE", indent: ifFrame.indent });
        return null;
      }

      // For normal statements, close any block whose opening indent >= current indent.
      // Single-line macro expansion inherits the caller's block context without closing it.
      if (!isMacroLine || blockStack.length > stackFloor) {
        while (blockStack.length > stackFloor && indent <= blockStack[blockStack.length - 1].indent) {
          blockStack.pop();
          emit(`${pad()}}`, srcLine);
        }
      }
    } else if (rule.action === "ELSE") {
      // end_keyword mode: keep ELSE at the EXACT same block depth as IF
      // so a single endKeyword closes the whole if / else statement.
      if (blockStack.length === 0 || blockStack[blockStack.length - 1].kind !== "IF") {
        return fail(
          srcLine,
          `I saw "${trimmed}" on line ${srcLine}, but there is no matching IF block open.`,
          trimmed,
          pickSuggestion("if", ir.rules)
        );
      }
      // Replace the IF frame in-place (depth stays unchanged!)
      blockStack[blockStack.length - 1] = { kind: "ELSE" };
      emit(`${"  ".repeat(blockStack.length - 1)}} else {`, srcLine);
      return null;
    }

    const expr = (val) => transformExpression(val ?? "", opReplacements, declaredVars);

    switch (rule.action) {
      case "PRINT": {
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__print(${expr(getSlot(slots, "expr", "value", "message"))});`, srcLine);
        break;
      }

      case "SET_VAR": {
        const rawName = slots.name;
        const rhs = expr(getSlot(slots, "expr", "value"));
        declaredVars.add(rawName);
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__env[${JSON.stringify(rawName)}] = ${rhs};`, srcLine);
        break;
      }

      case "IF": {
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}if (${expr(getSlot(slots, "cond", "condition"))}) {`, srcLine);
        blockStack.push(blockStyle === "indent" ? { kind: "IF", indent } : { kind: "IF" });
        break;
      }

      case "REPEAT_N": {
        const iterVar = `__r${repeatCounter++}`;
        const countExpr = expr(getSlot(slots, "count", "times"));
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}for (let ${iterVar} = 0; ${iterVar} < (${countExpr}); ${iterVar}++) {`, srcLine);
        blockStack.push(blockStyle === "indent" ? { kind: "REPEAT_N", indent } : { kind: "REPEAT_N" });
        emit(`${pad()}__step(${srcLine});`, srcLine);
        break;
      }

      case "WHILE": {
        const condExpr = expr(getSlot(slots, "cond", "condition"));
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}while (${condExpr}) {`, srcLine);
        blockStack.push(blockStyle === "indent" ? { kind: "WHILE", indent } : { kind: "WHILE" });
        emit(`${pad()}__step(${srcLine});`, srcLine);
        break;
      }

      case "CLEAR_CANVAS": {
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__canvas.clear();`, srcLine);
        break;
      }

      case "DRAW_CIRCLE": {
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(
          `${pad()}__canvas.circle(${expr(slots.x)}, ${expr(slots.y)}, ${expr(getSlot(slots, "r", "size"))}, ${expr(slots.color)});`,
          srcLine
        );
        break;
      }

      case "DRAW_RECT": {
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(
          `${pad()}__canvas.rect(${expr(slots.x)}, ${expr(slots.y)}, ${expr(slots.w)}, ${expr(slots.h)}, ${expr(slots.color)});`,
          srcLine
        );
        break;
      }

      case "DRAW_LINE": {
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(
          `${pad()}__canvas.line(${expr(slots.x1)}, ${expr(slots.y1)}, ${expr(slots.x2)}, ${expr(slots.y2)}, ${expr(slots.color)});`,
          srcLine
        );
        break;
      }

      case "MACRO": {
        const rawTemplate = String(rule.template ?? "");
        const isSourceMacro =
          rule.expandMode === "source" ||
          (rule.expandMode !== "js" && !looksLikeJsMacroTemplate(rawTemplate));

        if (isSourceMacro) {
          if (macroDepth >= MAX_MACRO_DEPTH) {
            return fail(
              srcLine,
              `Macro expansion exceeded the maximum depth of ${MAX_MACRO_DEPTH} on line ${srcLine} (possible self-referential macro).`,
              trimmed,
              "Check your MACRO rule templates to make sure a macro doesn't expand back to itself."
            );
          }

          let expandedSource = rawTemplate;
          for (const [k, v] of Object.entries(slots)) {
            expandedSource = expandedSource.replaceAll(`{${k}}`, v);
          }

          const expandedLines = expandedSource.replace(/\r\n/g, "\n").split("\n");
          const macroStackFloor = blockStack.length;
          for (const expandedLine of expandedLines) {
            const err = compileLine(expandedLine, srcLine, macroDepth + 1, macroStackFloor, true);
            if (err) return err;
          }
          break;
        }

        // Raw JS template fallback for programmatic JS macros
        let expanded = rawTemplate;
        for (const [k, v] of Object.entries(slots)) {
          expanded = expanded.replaceAll(`{${k}}`, expr(v));
        }
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}${expanded}`, srcLine);
        break;
      }

      default:
        return fail(srcLine, `Unsupported action "${rule.action}" on line ${srcLine}.`, trimmed);
    }

    return null;
  };

  for (let i = 0; i < lines.length; i++) {
    const err = compileLine(lines[i], i + 1, 0, 0, false);
    if (err) return err;
  }

  // Handle unclosed blocks at EOF
  if (blockStyle === "indent") {
    while (blockStack.length > 0) {
      blockStack.pop();
      emit(`${pad()}}`, lines.length);
    }
  } else if (blockStack.length > 0) {
    return fail(
      lines.length,
      `Reached the end of your program, but ${blockStack.length} block(s) still need "${endKeyword}" to close.`,
      lines[lines.length - 1] || "",
      `Add "${endKeyword}" on a new line at the end.`
    );
  }

  // Final syntax check on generated JS (without executing it)
  const code = jsLines.join("\n");
  try {
    // eslint-disable-next-line no-new-func
    new Function("__print", "__step", "__canvas", "Math", `"use strict";\nlet __line = 1;\n${code}`);
  } catch (err) {
    return {
      ok: false,
      code,
      lineMap,
      error: {
        line: lines.length || 1,
        message: `Generated JavaScript had a syntax issue: ${err.message}`,
        raw: "",
        suggestion: "Double-check quotes, numbers, and operator words on your lines.",
      },
    };
  }

  return {
    ok: true,
    code,
    lineMap,
    error: null,
  };
}
