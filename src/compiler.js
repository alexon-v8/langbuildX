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
 * Compile a rule pattern like "set {name} to {expr}" into a Unicode-aware RegExp
 * plus the ordered list of slot names.
 */
function compileRulePattern(pattern, caseSensitive) {
  const slotNames = [];
  let regexStr = "^";
  let lastIndex = 0;
  const slotRe = new RegExp(SLOT_PATTERN_SOURCE, "g");
  let match;

  // Determine how many slots follow each slot so trailing expression slots are greedy
  const matches = [];
  while ((match = slotRe.exec(pattern)) !== null) {
    matches.push({ name: match[1], index: match.index, end: match.index + match[0].length });
  }

  matches.forEach((m, i) => {
    const literal = pattern.slice(lastIndex, m.index);
    if (literal) {
      // Collapse literal whitespace into flexible \s+
      regexStr += escapeRegExp(literal).replace(/\s+/g, "\\s+");
    }
    slotNames.push(m.name);

    const isLast = i === matches.length - 1;
    const isNameSlot = m.name === "name";
    if (isNameSlot) {
      // Variable identifier (supports Unicode letters, marks, numbers, underscores)
      regexStr += "([\\p{L}\\p{M}_][\\p{L}\\p{M}\\p{N}_]*)";
    } else if (isLast) {
      regexStr += "(.+)";
    } else {
      regexStr += "(.+?)";
    }
    lastIndex = m.end;
  });

  const tail = pattern.slice(lastIndex);
  if (tail) {
    regexStr += escapeRegExp(tail).replace(/\s+/g, "\\s+");
  }

  regexStr += "$";
  const flags = caseSensitive ? "u" : "iu";
  return { regex: new RegExp(regexStr, flags), slotNames };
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
 * Map any Unicode identifier to a safe JS identifier, while keeping valid ASCII
 * identifiers unchanged for clean, readable generated JS.
 */
function createIdentifierMapper() {
  const map = new Map();
  let counter = 0;

  return {
    getOrCreate(name) {
      if (map.has(name)) return map.get(name);
      const isSimpleAscii = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name);
      const safe = isSimpleAscii ? name : `__u_${counter++}`;
      map.set(name, safe);
      return safe;
    },
    has(name) {
      return map.has(name);
    },
    getEntries() {
      return [...map.entries()];
    },
  };
}

/**
 * Transform an expression string:
 * 1. Keep string literals completely untouched.
 * 2. Replace custom operators using Unicode boundary lookarounds (`u` flag).
 * 3. Replace any previously declared Unicode variable names with their safe JS aliases.
 */
function transformExpression(rawExpr, opReplacements, idMapper) {
  const segments = splitStringLiterals(rawExpr.trim());

  // Precompute Unicode identifier replacement regexes (longest first)
  const unicodeVars = idMapper
    .getEntries()
    .filter(([orig, safe]) => orig !== safe)
    .sort((a, b) => b[0].length - a[0].length);

  return segments
    .map((seg) => {
      if (seg.isString) return seg.text;
      let text = seg.text;

      // Replace Unicode variable names first (with Unicode boundaries)
      for (const [orig, safe] of unicodeVars) {
        const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${escapeRegExp(orig)}(?![\\p{L}\\p{M}\\p{N}_])`, "gu");
        text = text.replace(re, safe);
      }

      // Replace custom operators with canonical JS operators
      for (const entry of opReplacements) {
        text = text.replace(entry.regex, ` ${entry.jsOp} `);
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
      ...compileRulePattern(rule.pattern.trim(), caseSensitive),
    }));

  const opReplacements = buildOperatorReplacements(ir.operators, caseSensitive);
  const idMapper = createIdentifierMapper();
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

    // Match line against ordered IR rules
    let matched = null;
    for (const entry of compiledRules) {
      const m = trimmed.match(entry.regex);
      if (m) {
        const slots = {};
        entry.slotNames.forEach((slotName, idx) => {
          slots[slotName] = m[idx + 1].trim();
        });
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

    const expr = (val) => transformExpression(val ?? "", opReplacements, idMapper);

    switch (rule.action) {
      case "PRINT": {
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__print(${expr(getSlot(slots, "expr", "value", "message"))});`, srcLine);
        break;
      }

      case "SET_VAR": {
        const rawName = slots.name;
        const jsName = idMapper.getOrCreate(rawName);
        const rhs = expr(getSlot(slots, "expr", "value"));
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        if (!declaredVars.has(jsName)) {
          declaredVars.add(jsName);
          emit(`${pad()}let ${jsName} = ${rhs};`, srcLine);
        } else {
          emit(`${pad()}${jsName} = ${rhs};`, srcLine);
        }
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
