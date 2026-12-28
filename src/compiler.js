/**
 * langbuildX — Dynamic Pattern-Based Compiler & JS Transpiler (v2)
 * Zero hardcoded language keywords: compiles strictly from active IR JSON.
 * Supports Unicode keywords/scripts (Devanagari, Bengali, Spanish, emojis),
 * string-literal-safe operator replacement with Unicode boundary lookarounds,
 * all 4 block styles ("indent", "end_keyword", "braces", "section_headers"),
 * inline statement separators ("none", "semicolon", "arrow"),
 * configurable stringQuotes, source-line mapping, __step(line) infinite-loop
 * guard injection, and all IR v2 domain actions.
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
 * Strip matching outer quotes ("..." or '...') from a string if present.
 */
function stripQuotes(raw) {
  const s = String(raw ?? "").trim();
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return s.slice(1, -1);
    }
  }
  return s;
}

/**
 * Resolve custom quote configuration from ir.meta.syntax.stringQuotes.
 * Returns [openQuote, closeQuote] for non-standard quotes, or null for standard quotes.
 */
function resolveQuotePair(stringQuotes) {
  if (Array.isArray(stringQuotes) && stringQuotes.length >= 2) {
    const open = String(stringQuotes[0]);
    const close = String(stringQuotes[1]);
    if (open && close && !(open === '"' && close === '"') && !(open === "'" && close === "'")) {
      return [open, close];
    }
    return null;
  }
  if (typeof stringQuotes === "string") {
    const t = stringQuotes.trim();
    if (t === "guillemet" || t === "«»") return ["«", "»"];
    if (t.length === 2 && t[0] !== t[1]) return [t[0], t[1]];
  }
  return null;
}

/**
 * Normalize custom quote pairs (e.g. «hello») into standard JS double-quoted strings ("hello").
 */
function normalizeCustomQuotes(input, quotePair) {
  if (!quotePair || typeof input !== "string" || !input.includes(quotePair[0])) {
    return input;
  }
  const [openQ, closeQ] = quotePair;
  let out = "";
  let i = 0;
  let inStdQuote = null;

  while (i < input.length) {
    const ch = input[i];
    if (inStdQuote) {
      out += ch;
      if (ch === "\\" && i + 1 < input.length) {
        out += input[++i];
      } else if (ch === inStdQuote) {
        inStdQuote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inStdQuote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (input.startsWith(openQ, i)) {
      i += openQ.length;
      let inner = "";
      while (i < input.length && !input.startsWith(closeQ, i)) {
        const c = input[i];
        if (c === "\\" && i + 1 < input.length) {
          inner += input[++i];
        } else {
          inner += c;
        }
        i += 1;
      }
      if (input.startsWith(closeQ, i)) {
        i += closeQ.length;
      }
      out += JSON.stringify(inner);
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Split a line by a delimiter (e.g. ";" or "->") strictly outside quotes, (...), [...], and {...}.
 */
function splitOutsideDelimiters(line, sep, quotePair = null) {
  const parts = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let inQuote = null;
  let inCustomQuote = false;
  const openQ = quotePair ? quotePair[0] : null;
  const closeQ = quotePair ? quotePair[1] : null;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];

    if (inCustomQuote) {
      if (closeQ && line.startsWith(closeQ, i)) {
        inCustomQuote = false;
        i += closeQ.length - 1;
      }
      continue;
    }

    if (inQuote) {
      if (ch === "\\" && i + 1 < line.length) {
        i += 1;
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }

    if (openQ && line.startsWith(openQ, i)) {
      inCustomQuote = true;
      i += openQ.length - 1;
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
    } else if (
      parenDepth === 0 &&
      bracketDepth === 0 &&
      braceDepth === 0 &&
      line.startsWith(sep, i)
    ) {
      parts.push(line.slice(start, i).trim());
      i += sep.length - 1;
      start = i + 1;
    }
  }

  parts.push(line.slice(start).trim());
  return parts.filter((p) => p.length > 0);
}

/**
 * Heuristic check for whether a MACRO/CUSTOM_ACTION template is direct JavaScript runtime code
 * (vs. source-level syntax that should be compiled recursively through IR rules).
 */
function looksLikeJsMacroTemplate(template) {
  const trimmed = String(template ?? "").trim();
  if (!trimmed) return false;
  return (
    /\b(__print|__step|__canvas\.|__story\.|__data\.|__audio\.|__rules\.|__line\s*=|Math\.)/.test(trimmed) ||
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

    if (token === jsOp) continue;

    const firstChar = [...token][0];
    const lastChar = [...token][token.length - 1];
    const escaped = escapeRegExp(token).replace(/\s+/g, "\\s+");

    const prefix = isWordCharStart(firstChar) ? "(?<![\\p{L}\\p{N}_])" : "";
    const suffix = isWordCharStart(lastChar) ? "(?![\\p{L}\\p{N}_])" : "";
    const flags = caseSensitive ? "gu" : "giu";

    entries.push({
      length: token.length,
      regex: new RegExp(`${prefix}${escaped}${suffix}`, flags),
      jsOp,
    });
  }

  entries.sort((a, b) => b.length - a.length);
  return entries;
}

/**
 * Transform an expression string:
 * 1. Normalize custom string quotes (e.g. «hello» -> "hello").
 * 2. Keep string literals completely untouched.
 * 3. Replace declared variable references (excluding local function params) with __env["varName"].
 * 4. Replace custom operators using Unicode boundary lookarounds (`u` flag).
 */
function transformExpression(rawExpr, opReplacements, declaredVars, localParams = null, quotePair = null) {
  const normalized = normalizeCustomQuotes(String(rawExpr ?? "").trim(), quotePair);
  const segments = splitStringLiterals(normalized);

  const varNames = [...declaredVars]
    .filter((v) => !(localParams && localParams.has(v)))
    .sort((a, b) => b.length - a.length);
  const placeholders = [];

  return segments
    .map((seg) => {
      if (seg.isString) return seg.text;
      let text = seg.text;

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

      for (const entry of opReplacements) {
        text = text.replace(entry.regex, ` ${entry.jsOp} `);
      }

      for (const { token, target } of placeholders) {
        text = text.replaceAll(token, target);
      }

      return text.replace(/\s{2,}/g, " ").trim();
    })
    .join(" ")
    .replace(/\s+([,)\]])/g, "$1")
    .replace(/([(\[])\s+/g, "$1")
    .trim();
}

/**
 * Helper: compile a raw slot as a quoted string literal if it is a bare token,
 * or as a JS expression if it is already quoted, numeric, boolean, or references a variable.
 */
function compileValueOrLiteral(raw, exprFn, declaredVars, localParams = null) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "undefined";
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return exprFn(trimmed);
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed) || /^(true|false|null)$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (declaredVars.has(trimmed) || (localParams && localParams.has(trimmed))) {
    return exprFn(trimmed);
  }
  if (/[+\-*/()]/.test(trimmed)) {
    return exprFn(trimmed);
  }
  return JSON.stringify(trimmed);
}

/**
 * Helper: compile a slot as a string identifier (table name, scene id, pitch, event name, etc.).
 * Keeps quoted strings and declared variable references as expressions; quotes bare tokens.
 */
function compileStringOrVar(raw, exprFn, declaredVars, localParams = null, fallback = "null") {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return fallback;
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return exprFn(trimmed);
  }
  if (declaredVars.has(trimmed) || (localParams && localParams.has(trimmed))) {
    return exprFn(trimmed);
  }
  return JSON.stringify(trimmed);
}

/**
 * Helper: parse a comma-separated list of JS expressions (ignoring commas inside quotes/brackets).
 */
function splitArgList(raw, quotePair = null) {
  const s = String(raw ?? "").trim();
  if (!s) return [];
  return splitOutsideDelimiters(s, ",", quotePair);
}

/**
 * Helper: parse inline rule trigger actions like `set light = "on"` or `alarm = true; status = "alert"`
 * into a JSON-safe setState object expression + readable action label.
 */
function parseTriggerAction(rawAction, exprFn, declaredVars, localParams, quotePair) {
  const text = normalizeCustomQuotes(String(rawAction ?? "").trim(), quotePair);
  if (!text) return { label: JSON.stringify("triggered"), setStateJs: "null", messageJs: "null" };

  const setStateEntries = [];
  const clauses = splitOutsideDelimiters(text, ";", quotePair);
  const messageParts = [];

  for (const clause of clauses) {
    const clean = clause.replace(/^(set|let)\s+/i, "").trim();
    const assignMatch = clean.match(/^([\p{L}\p{N}_]+)\s*(?:=|to)\s*(.+)$/iu);
    if (assignMatch) {
      const k = assignMatch[1].trim();
      const v = compileValueOrLiteral(assignMatch[2].trim(), exprFn, declaredVars, localParams);
      setStateEntries.push(`${JSON.stringify(k)}: ${v}`);
      messageParts.push(`${k} = ${stripQuotes(assignMatch[2].trim())}`);
    } else if (clean) {
      messageParts.push(stripQuotes(clean));
    }
  }

  const label = JSON.stringify(text);
  const setStateJs = setStateEntries.length > 0 ? `{ ${setStateEntries.join(", ")} }` : "null";
  const messageJs = messageParts.length > 0 ? JSON.stringify(messageParts.join(", ")) : "null";
  return { label, setStateJs, messageJs };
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
export function compile(source, ir, options = {}) {
  const debug = Boolean(options && options.debug);
  const knownVars = Array.isArray(options && options.knownVars) ? options.knownVars : [];
  const ast = [];

  if (!ir || !ir.meta || !Array.isArray(ir.rules)) {
    return {
      ok: false,
      code: "",
      lineMap: {},
      ast,
      error: {
        line: 1,
        message: "Active language definition (IR) is missing or invalid.",
        raw: "",
        suggestion: "Select a preset or restore a valid Language JSON.",
      },
    };
  }

  const syntax = ir.meta.syntax && typeof ir.meta.syntax === "object" ? ir.meta.syntax : {};
  const caseSensitive = Boolean(ir.meta.caseSensitive);
  const commentPrefix = typeof ir.meta.commentPrefix === "string" ? ir.meta.commentPrefix.trim() : "";

  const rawBlockStyle = syntax.blockStyle || ir.meta.blockStyle || "indent";
  const blockStyle = ["indent", "end_keyword", "braces", "section_headers"].includes(rawBlockStyle)
    ? rawBlockStyle
    : "indent";

  const endKeyword = typeof (syntax.endKeyword ?? ir.meta.endKeyword) === "string"
    ? (syntax.endKeyword ?? ir.meta.endKeyword).trim()
    : "";
  const openBlockToken = typeof syntax.openBlockToken === "string" && syntax.openBlockToken.trim()
    ? syntax.openBlockToken.trim()
    : "{";
  const closeBlockToken = typeof syntax.closeBlockToken === "string" && syntax.closeBlockToken.trim()
    ? syntax.closeBlockToken.trim()
    : "}";
  const statementSeparator = ["none", "semicolon", "arrow"].includes(syntax.statementSeparator)
    ? syntax.statementSeparator
    : "none";
  const quotePair = resolveQuotePair(syntax.stringQuotes);

  const compiledRules = ir.rules
    .filter((r) => r && r.action && r.pattern)
    .map((rule) => ({
      rule,
      pattern: rule.pattern.trim(),
    }));

  const opReplacements = buildOperatorReplacements(ir.operators, caseSensitive);
  const declaredVars = new Set(
    knownVars.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim())
  );

  const endKeywordRegex =
    blockStyle === "end_keyword" && endKeyword
      ? new RegExp(`^${escapeRegExp(endKeyword)}$`, caseSensitive ? "u" : "iu")
      : null;

  const closeBraceRegex =
    blockStyle === "braces" && closeBlockToken
      ? new RegExp(`^${escapeRegExp(closeBlockToken)}$`, caseSensitive ? "u" : "iu")
      : null;

  const elseRulePatterns = compiledRules
    .filter((c) => c.rule.action === "ELSE")
    .map((c) => c.pattern);

  const lines = String(source ?? "").replace(/\r\n/g, "\n").split("\n");

  const jsLines = [];
  const lineMap = {};
  const blockStack = [];
  let repeatCounter = 0;

  const pad = () => "  ".repeat(blockStack.length);

  const emit = (text, srcLine) => {
    jsLines.push(text);
    if (srcLine) {
      lineMap[jsLines.length] = srcLine;
    }
    if (debug && srcLine && text.trim() === `__line = ${srcLine};`) {
      jsLines.push(`${pad()}__trace(${srcLine});`);
      lineMap[jsLines.length] = srcLine;
    }
  };

  emit("const __env = Object.create(null);");

  const fail = (line, message, raw, suggestion) => ({
    ok: false,
    code: jsLines.join("\n"),
    lineMap,
    ast,
    error: {
      line,
      message,
      raw: raw ?? "",
      suggestion: suggestion || pickSuggestion(raw ?? "", ir.rules),
    },
  });

  const getActiveLocalParams = () => {
    const params = new Set();
    for (const frame of blockStack) {
      if (frame.localParams) {
        for (const p of frame.localParams) params.add(p);
      }
    }
    return params.size > 0 ? params : null;
  };

  const matchRules = (candidateText) => {
    const normalizedCandidate = quotePair ? normalizeCustomQuotes(candidateText, quotePair) : candidateText;
    for (const entry of compiledRules) {
      const slots = matchPatternBalanced(normalizedCandidate, entry.pattern, caseSensitive);
      if (slots) {
        return { rule: entry.rule, pattern: entry.pattern, slots };
      }
    }
    return null;
  };

  const isBraceElseLine = (trimmed) => {
    if (blockStyle !== "braces" || !closeBlockToken) return false;
    if (!trimmed.startsWith(closeBlockToken)) return false;
    let rest = trimmed.slice(closeBlockToken.length).trim();
    if (!rest) return false;
    if (openBlockToken && rest.endsWith(openBlockToken)) {
      rest = rest.slice(0, rest.length - openBlockToken.length).trim();
    }
    for (const pat of elseRulePatterns) {
      const cleanPat = openBlockToken && pat.endsWith(openBlockToken)
        ? pat.slice(0, pat.length - openBlockToken.length).trim()
        : pat;
      if (matchPatternBalanced(rest, cleanPat, caseSensitive)) {
        return true;
      }
    }
    return /^else$/i.test(rest);
  };

  const closeAllBlocks = (srcLine, floor = 0) => {
    while (blockStack.length > floor) {
      blockStack.pop();
      emit(`${pad()}}`, srcLine);
    }
  };

  const compileStatement = (rawLine, srcLine, macroDepth = 0, stackFloor = 0, isMacroLine = false, isPipeline = false) => {
    const trimmed = rawLine.trim();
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

    // Handle braces block closing & `} else {`
    if (blockStyle === "braces") {
      if (closeBraceRegex && closeBraceRegex.test(trimmed)) {
        if (blockStack.length === 0) {
          return fail(
            srcLine,
            `I found "${trimmed}" on line ${srcLine}, but there is no open block to close.`,
            trimmed,
            `Remove the extra "${closeBlockToken}" or open a block with "${openBlockToken}" first.`
          );
        }
        blockStack.pop();
        emit(`${pad()}}`, srcLine);
        return null;
      }

      if (isBraceElseLine(trimmed)) {
        if (blockStack.length === 0 || blockStack[blockStack.length - 1].kind !== "IF") {
          return fail(
            srcLine,
            `I saw "${trimmed}" on line ${srcLine}, but there is no matching IF block open.`,
            trimmed,
            pickSuggestion("if", ir.rules)
          );
        }
        blockStack[blockStack.length - 1] = { kind: "ELSE" };
        emit(`${"  ".repeat(blockStack.length - 1)}} else {`, srcLine);
        return null;
      }
    }

    // Match line against ordered IR rules using balanced-delimiter scanning.
    // In braces mode, if the line ends with openBlockToken, prefer matching
    // without it so a trailing {cond} or {params} slot never swallows the brace.
    let matched = null;
    if (blockStyle === "braces" && openBlockToken && trimmed.endsWith(openBlockToken)) {
      const withoutOpen = trimmed.slice(0, trimmed.length - openBlockToken.length).trim();
      if (withoutOpen) {
        const strippedMatch = matchRules(withoutOpen);
        if (strippedMatch && !strippedMatch.pattern.endsWith(openBlockToken)) {
          matched = strippedMatch;
        }
      }
    }
    if (!matched) {
      matched = matchRules(trimmed);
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
        while (blockStack.length > stackFloor && blockStack[blockStack.length - 1].indent > indent) {
          blockStack.pop();
          emit(`${pad()}}`, srcLine);
        }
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
        ast.push({
          line: srcLine,
          raw: trimmed,
          ruleId: rule.id ?? null,
          action: rule.action,
          pattern: matched.pattern,
          slots: { ...slots },
        });
        return null;
      }

      if (!isMacroLine || blockStack.length > stackFloor) {
        while (blockStack.length > stackFloor && indent <= blockStack[blockStack.length - 1].indent) {
          blockStack.pop();
          emit(`${pad()}}`, srcLine);
        }
      }
    } else if (rule.action === "ELSE") {
      if (blockStack.length === 0 || blockStack[blockStack.length - 1].kind !== "IF") {
        return fail(
          srcLine,
          `I saw "${trimmed}" on line ${srcLine}, but there is no matching IF block open.`,
          trimmed,
          pickSuggestion("if", ir.rules)
        );
      }
      blockStack[blockStack.length - 1] = { kind: "ELSE" };
      emit(`${"  ".repeat(blockStack.length - 1)}} else {`, srcLine);
      ast.push({
        line: srcLine,
        raw: trimmed,
        ruleId: rule.id ?? null,
        action: rule.action,
        pattern: matched.pattern,
        slots: { ...slots },
      });
      return null;
    }

    // In section_headers mode, a new SCENE_DEF cleanly closes any open inner blocks
    if (blockStyle === "section_headers" && rule.action === "SCENE_DEF" && blockStack.length > stackFloor) {
      closeAllBlocks(srcLine, stackFloor);
    }

    const localParams = getActiveLocalParams();
    const transformedExprs = [];
    const expr = (val) => {
      const raw = val ?? "";
      const out = transformExpression(raw, opReplacements, declaredVars, localParams, quotePair);
      if (out && out !== String(raw).trim()) {
        transformedExprs.push(out);
      }
      return out;
    };
    const valOrLit = (val) => compileValueOrLiteral(val, expr, declaredVars, localParams);
    const strOrVar = (val, fallback = "null") => compileStringOrVar(val, expr, declaredVars, localParams, fallback);

    const pushBlock = (kind, extra = {}) => {
      blockStack.push(blockStyle === "indent" ? { kind, indent, ...extra } : { kind, ...extra });
    };

    const astEntry = {
      line: srcLine,
      raw: trimmed,
      ruleId: rule.id ?? null,
      action: rule.action,
      pattern: matched.pattern,
      slots: { ...slots },
    };
    ast.push(astEntry);

    switch (rule.action) {
      case "PRINT": {
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__print(${expr(getSlot(slots, "expr", "value", "message", "text"))});`, srcLine);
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
        pushBlock("IF");
        break;
      }

      case "REPEAT_N": {
        const iterVar = `__r${repeatCounter++}`;
        const countExpr = expr(getSlot(slots, "count", "times"));
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}for (let ${iterVar} = 0; ${iterVar} < (${countExpr}); ${iterVar}++) {`, srcLine);
        pushBlock("REPEAT_N");
        emit(`${pad()}__step(${srcLine});`, srcLine);
        break;
      }

      case "WHILE": {
        const condExpr = expr(getSlot(slots, "cond", "condition"));
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}while (${condExpr}) {`, srcLine);
        pushBlock("WHILE");
        emit(`${pad()}__step(${srcLine});`, srcLine);
        break;
      }

      case "LIST_NEW": {
        const rawName = getSlot(slots, "name", "list");
        const rawItems = getSlot(slots, "items", "values", "expr");
        const items = rawItems ? splitArgList(rawItems, quotePair).map((it) => valOrLit(it)) : [];
        if (rawName) declaredVars.add(rawName);
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__env[${JSON.stringify(rawName)}] = [${items.join(", ")}];`, srcLine);
        break;
      }

      case "LIST_PUSH": {
        const rawName = getSlot(slots, "name", "list");
        const item = valOrLit(getSlot(slots, "item", "value", "expr"));
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}if (!Array.isArray(__env[${JSON.stringify(rawName)}])) __env[${JSON.stringify(rawName)}] = [];`, srcLine);
        emit(`${pad()}__env[${JSON.stringify(rawName)}].push(${item});`, srcLine);
        break;
      }

      case "FUNC_DEF": {
        const rawName = getSlot(slots, "name");
        const rawParams = getSlot(slots, "params", "args");
        const paramList = rawParams
          ? rawParams
              .split(",")
              .map((p) => p.trim())
              .filter((p) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(p))
          : [];
        if (rawName) declaredVars.add(rawName);
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__env[${JSON.stringify(rawName)}] = function(${paramList.join(", ")}) {`, srcLine);
        pushBlock("FUNC_DEF", { localParams: new Set(paramList) });
        emit(`${pad()}__step(${srcLine});`, srcLine);
        break;
      }

      case "FUNC_CALL": {
        const rawName = getSlot(slots, "name");
        const rawArgs = getSlot(slots, "args", "params");
        const args = rawArgs ? splitArgList(rawArgs, quotePair).map((a) => expr(a)) : [];
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(
          `${pad()}if (typeof __env[${JSON.stringify(rawName)}] === "function") { __env[${JSON.stringify(rawName)}](${args.join(", ")}); }`,
          srcLine
        );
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
          `${pad()}__canvas.circle(${expr(slots.x)}, ${expr(slots.y)}, ${expr(getSlot(slots, "r", "size"))}, ${valOrLit(slots.color)});`,
          srcLine
        );
        break;
      }

      case "DRAW_RECT": {
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(
          `${pad()}__canvas.rect(${expr(slots.x)}, ${expr(slots.y)}, ${expr(slots.w)}, ${expr(slots.h)}, ${valOrLit(slots.color)});`,
          srcLine
        );
        break;
      }

      case "DRAW_LINE": {
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(
          `${pad()}__canvas.line(${expr(slots.x1)}, ${expr(slots.y1)}, ${expr(slots.x2)}, ${expr(slots.y2)}, ${valOrLit(slots.color)});`,
          srcLine
        );
        break;
      }

      case "DRAW_TEXT": {
        const xExpr = expr(getSlot(slots, "x"));
        const yExpr = expr(getSlot(slots, "y"));
        const textExpr = expr(getSlot(slots, "text", "value", "message", "expr"));
        const colorRaw = getSlot(slots, "color");
        const sizeRaw = getSlot(slots, "size");
        const colorJs = colorRaw ? valOrLit(colorRaw) : '"#e5e7eb"';
        const sizeJs = sizeRaw ? expr(sizeRaw) : "14";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__canvas.text(${xExpr}, ${yExpr}, ${textExpr}, ${colorJs}, ${sizeJs});`, srcLine);
        break;
      }

      // ---- Story / Interactive Fiction ----
      case "SCENE_DEF": {
        const idRaw = getSlot(slots, "id", "name", "scene", "title");
        const titleRaw = getSlot(slots, "title", "label");
        const idJs = strOrVar(idRaw, JSON.stringify("start"));
        const titleJs = titleRaw && titleRaw !== idRaw ? valOrLit(titleRaw) : "undefined";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__story.scene(${idJs}, ${titleJs});`, srcLine);
        break;
      }

      case "NARRATION": {
        const textJs = valOrLit(getSlot(slots, "text", "expr", "message", "value"));
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__story.say(${textJs});`, srcLine);
        break;
      }

      case "CHOICE": {
        const labelJs = valOrLit(getSlot(slots, "label", "text", "choice"));
        const targetJs = strOrVar(getSlot(slots, "target", "scene", "to", "next"));
        const ifFlagJs = getSlot(slots, "ifFlag", "flag", "when") ? strOrVar(getSlot(slots, "ifFlag", "flag", "when")) : "undefined";
        const setFlagJs = getSlot(slots, "setFlag", "set") ? strOrVar(getSlot(slots, "setFlag", "set")) : "undefined";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__story.choice(${labelJs}, ${targetJs}, ${ifFlagJs}, ${setFlagJs});`, srcLine);
        break;
      }

      case "GOTO_SCENE": {
        const targetJs = strOrVar(getSlot(slots, "target", "scene", "id", "name"));
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__story.goto(${targetJs});`, srcLine);
        break;
      }

      case "SET_FLAG": {
        const flagJs = strOrVar(getSlot(slots, "name", "flag"));
        const valRaw = getSlot(slots, "value", "state");
        const valJs = valRaw ? expr(valRaw) : "true";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__story.flag(${flagJs}, ${valJs});`, srcLine);
        break;
      }

      case "IF_FLAG": {
        const flagJs = strOrVar(getSlot(slots, "flag", "name", "cond"));
        const labelRaw = getSlot(slots, "label", "text", "choice");
        const targetRaw = getSlot(slots, "target", "scene", "to");
        const setFlagRaw = getSlot(slots, "setFlag", "set");
        const labelJs = labelRaw ? valOrLit(labelRaw) : flagJs;
        const targetJs = targetRaw ? strOrVar(targetRaw) : "undefined";
        const setFlagJs = setFlagRaw ? strOrVar(setFlagRaw) : "undefined";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__story.ifChoice(${flagJs}, ${labelJs}, ${targetJs}, ${setFlagJs});`, srcLine);
        break;
      }

      // ---- Data / Pipeline ----
      case "DATA_LOAD": {
        const nameRaw = getSlot(slots, "name", "table", "dataset");
        const rowsRaw = getSlot(slots, "rows", "data", "values", "source");
        const colsRaw = getSlot(slots, "columns", "cols");
        const nameJs = strOrVar(nameRaw, JSON.stringify("data"));
        let rowsJs = "[]";
        if (rowsRaw) {
          const rt = rowsRaw.trim();
          if (rt.startsWith("[") || rt.startsWith("{") || rt.startsWith('"') || rt.startsWith("'")) {
            rowsJs = expr(rt);
          } else if (declaredVars.has(rt)) {
            rowsJs = expr(rt);
          } else {
            rowsJs = JSON.stringify(rt);
          }
        }
        const colsJs = colsRaw
          ? colsRaw.trim().startsWith("[") || colsRaw.trim().startsWith('"') || colsRaw.trim().startsWith("'")
            ? expr(colsRaw)
            : JSON.stringify(colsRaw.trim())
          : "undefined";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__pipe = __data.load(${nameJs}, ${rowsJs}, ${colsJs});`, srcLine);
        break;
      }

      case "DATA_ADD_ROW": {
        const tableRaw = getSlot(slots, "table", "name");
        const tableJs = isPipeline && !tableRaw ? "__pipe" : tableRaw ? strOrVar(tableRaw) : "__pipe";
        const rowRaw = getSlot(slots, "row", "values", "data", "expr");
        let rowJs = "{}";
        if (rowRaw) {
          const rt = rowRaw.trim();
          if (rt.startsWith("{") || rt.startsWith("[") || rt.startsWith('"') || rt.startsWith("'")) {
            rowJs = expr(rt);
          } else {
            rowJs = JSON.stringify(rt);
          }
        }
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__pipe = __data.addRow(${tableJs}, ${rowJs});`, srcLine);
        break;
      }

      case "DATA_FILTER": {
        const tableRaw = getSlot(slots, "table", "name");
        const tableJs = tableRaw ? strOrVar(tableRaw) : "__pipe";
        const condRaw = getSlot(slots, "cond", "condition", "where");
        const fieldRaw = getSlot(slots, "field", "column", "col");
        const opRaw = getSlot(slots, "op", "operator");
        const valueRaw = getSlot(slots, "value", "val");
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        if (condRaw) {
          emit(`${pad()}__pipe = __data.filter(${tableJs}, ${JSON.stringify(condRaw.trim())});`, srcLine);
        } else if (fieldRaw && opRaw && valueRaw) {
          emit(
            `${pad()}__pipe = __data.filter(${tableJs}, ${JSON.stringify(fieldRaw.trim())}, ${JSON.stringify(opRaw.trim())}, ${valOrLit(valueRaw)});`,
            srcLine
          );
        } else if (fieldRaw) {
          emit(`${pad()}__pipe = __data.filter(${tableJs}, ${JSON.stringify(fieldRaw.trim())});`, srcLine);
        } else {
          emit(`${pad()}__pipe = __data.filter(${tableJs});`, srcLine);
        }
        break;
      }

      case "DATA_SORT": {
        const tableRaw = getSlot(slots, "table", "name");
        const tableJs = tableRaw ? strOrVar(tableRaw) : "__pipe";
        const fieldRaw = getSlot(slots, "field", "column", "col", "by");
        const dirRaw = getSlot(slots, "dir", "direction", "order");
        const dirJs = dirRaw ? strOrVar(dirRaw) : JSON.stringify("asc");
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__pipe = __data.sort(${tableJs}, ${strOrVar(fieldRaw)}, ${dirJs});`, srcLine);
        break;
      }

      case "DATA_AGGREGATE": {
        const tableRaw = getSlot(slots, "table", "name");
        const tableJs = tableRaw ? strOrVar(tableRaw) : "__pipe";
        const opRaw = getSlot(slots, "op", "agg", "fn", "func") || rule.op || (rule.pattern ? rule.pattern.trim().split(/\s+/)[0] : "count");
        const fieldRaw = getSlot(slots, "field", "column", "col");
        const titleRaw = getSlot(slots, "title", "label");
        const titleJs = titleRaw ? valOrLit(titleRaw) : "undefined";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__data.aggregate(${tableJs}, ${strOrVar(opRaw, JSON.stringify("count"))}, ${strOrVar(fieldRaw, JSON.stringify(""))}, ${titleJs});`, srcLine);
        break;
      }

      case "RENDER_TABLE": {
        const tableRaw = getSlot(slots, "table", "name");
        const tableJs = tableRaw ? strOrVar(tableRaw) : "__pipe";
        const titleRaw = getSlot(slots, "title", "label");
        const titleJs = titleRaw ? valOrLit(titleRaw) : "undefined";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__pipe = __data.table(${tableJs}, ${titleJs});`, srcLine);
        break;
      }

      case "RENDER_BAR_CHART": {
        const tableRaw = getSlot(slots, "table", "name");
        const tableJs = tableRaw ? strOrVar(tableRaw) : "__pipe";
        const xRaw = getSlot(slots, "x", "xKey", "label", "labels");
        const yRaw = getSlot(slots, "y", "yKey", "value", "values");
        const titleRaw = getSlot(slots, "title");
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(
          `${pad()}__pipe = __data.barChart(${tableJs}, ${xRaw ? strOrVar(xRaw) : "undefined"}, ${yRaw ? strOrVar(yRaw) : "undefined"}, ${titleRaw ? valOrLit(titleRaw) : "undefined"});`,
          srcLine
        );
        break;
      }

      // ---- Music / Audio ----
      case "SET_TEMPO": {
        const bpmJs = expr(getSlot(slots, "bpm", "tempo", "value"));
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__audio.tempo(${bpmJs});`, srcLine);
        break;
      }

      case "PLAY_NOTE": {
        const pitchJs = strOrVar(getSlot(slots, "pitch", "note"), JSON.stringify("C4"));
        const beatsRaw = getSlot(slots, "beats", "duration", "len");
        const beatsJs = beatsRaw ? expr(beatsRaw) : "1";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__audio.note(${pitchJs}, ${beatsJs});`, srcLine);
        break;
      }

      case "PLAY_CHORD": {
        const pitchesRaw = getSlot(slots, "pitches", "notes", "chord");
        const pitchesJs = pitchesRaw
          ? pitchesRaw.trim().startsWith("[")
            ? expr(pitchesRaw)
            : strOrVar(pitchesRaw)
          : JSON.stringify("C4 E4 G4");
        const beatsRaw = getSlot(slots, "beats", "duration", "len");
        const beatsJs = beatsRaw ? expr(beatsRaw) : "1";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__audio.chord(${pitchesJs}, ${beatsJs});`, srcLine);
        break;
      }

      case "PLAY_DRUM": {
        const drumJs = strOrVar(getSlot(slots, "drum", "kind", "sound", "name"), JSON.stringify("kick"));
        const beatsRaw = getSlot(slots, "beats", "duration", "len");
        const beatsJs = beatsRaw ? expr(beatsRaw) : "0.5";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__audio.drum(${drumJs}, ${beatsJs});`, srcLine);
        break;
      }

      case "REST": {
        const beatsRaw = getSlot(slots, "beats", "duration", "len");
        const beatsJs = beatsRaw ? expr(beatsRaw) : "1";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__audio.rest(${beatsJs});`, srcLine);
        break;
      }

      case "LOOP_PATTERN": {
        const countRaw = getSlot(slots, "count", "times");
        if (countRaw) {
          const iterVar = `__r${repeatCounter++}`;
          emit(`${pad()}__line = ${srcLine};`, srcLine);
          emit(`${pad()}for (let ${iterVar} = 0; ${iterVar} < (${expr(countRaw)}); ${iterVar}++) {`, srcLine);
          pushBlock("LOOP_PATTERN");
          emit(`${pad()}__step(${srcLine});`, srcLine);
        } else {
          const flagRaw = getSlot(slots, "flag", "value", "enabled");
          const flagJs = flagRaw ? (/^(off|false|no|0)$/i.test(flagRaw.trim()) ? "false" : "true") : "true";
          emit(`${pad()}__line = ${srcLine};`, srcLine);
          emit(`${pad()}__audio.loop(${flagJs});`, srcLine);
        }
        break;
      }

      // ---- Rules / Reactive State Machine ----
      case "DEFINE_STATE": {
        const nameJs = strOrVar(getSlot(slots, "name", "state"), JSON.stringify("state"));
        const valRaw = getSlot(slots, "value", "initial", "expr");
        const valJs = valRaw ? valOrLit(valRaw) : "null";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__rules.state(${nameJs}, ${valJs});`, srcLine);
        break;
      }

      case "TRANSITION_STATE": {
        const nameJs = strOrVar(getSlot(slots, "name", "state"));
        const valJs = valOrLit(getSlot(slots, "value", "to", "next", "expr"));
        const msgRaw = getSlot(slots, "message", "msg", "label");
        const msgJs = msgRaw ? valOrLit(msgRaw) : "undefined";
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__rules.transition(${nameJs}, ${valJs}, ${msgJs});`, srcLine);
        break;
      }

      case "ON_TRIGGER": {
        const evtJs = strOrVar(getSlot(slots, "event", "trigger", "when"));
        const stateKeyRaw = getSlot(slots, "name", "state");
        const stateValRaw = getSlot(slots, "value", "to");
        const msgRaw = getSlot(slots, "message", "msg");
        const actionRaw = getSlot(slots, "action", "do", "then", "label");
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        if (stateKeyRaw && stateValRaw !== "") {
          const valJs = valOrLit(stateValRaw);
          const cleanKey = stripQuotes(stateKeyRaw);
          const labelJs = JSON.stringify(`set ${cleanKey} = ${stripQuotes(stateValRaw)}`);
          const messageJs = msgRaw ? valOrLit(msgRaw) : labelJs;
          emit(
            `${pad()}__rules.on(${evtJs}, ${labelJs}, { ${JSON.stringify(cleanKey)}: ${valJs} }, ${messageJs});`,
            srcLine
          );
        } else if (actionRaw) {
          const parsed = parseTriggerAction(actionRaw, expr, declaredVars, localParams, quotePair);
          emit(`${pad()}__rules.on(${evtJs}, ${parsed.label}, ${parsed.setStateJs}, ${parsed.messageJs});`, srcLine);
        } else if (msgRaw) {
          const messageJs = valOrLit(msgRaw);
          emit(`${pad()}__rules.on(${evtJs}, ${messageJs}, null, ${messageJs});`, srcLine);
        } else {
          emit(`${pad()}__rules.on(${evtJs}, "triggered", null, null);`, srcLine);
        }
        break;
      }

      case "EMIT_EVENT": {
        const evtJs = strOrVar(getSlot(slots, "event", "name", "trigger"));
        emit(`${pad()}__line = ${srcLine};`, srcLine);
        emit(`${pad()}__rules.emit(${evtJs});`, srcLine);
        break;
      }

      case "CUSTOM_ACTION":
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
            const err = compileStatement(expandedLine, srcLine, macroDepth + 1, macroStackFloor, true, isPipeline);
            if (err) return err;
          }
          break;
        }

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

    if (transformedExprs.length > 0) {
      astEntry.transformedExprs = transformedExprs;
    }

    return null;
  };

  const compileLine = (rawLine, srcLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return null;
    if (commentPrefix && trimmed.startsWith(commentPrefix)) return null;

    const leadingIndent = rawLine.slice(0, rawLine.length - rawLine.trimStart().length);

    if (statementSeparator === "semicolon") {
      const parts = splitOutsideDelimiters(trimmed, ";", quotePair);
      if (parts.length > 1) {
        for (const part of parts) {
          const err = compileStatement(`${leadingIndent}${part}`, srcLine, 0, 0, false, false);
          if (err) return err;
        }
        return null;
      }
    } else if (statementSeparator === "arrow") {
      // Only split `->` as a pipeline separator when NO rule pattern containing `->` matches the whole line!
      const wholeMatch = matchRules(trimmed);
      if (!(wholeMatch && wholeMatch.pattern.includes("->"))) {
        const parts = splitOutsideDelimiters(trimmed, "->", quotePair);
        if (parts.length > 1) {
          for (const part of parts) {
            const err = compileStatement(`${leadingIndent}${part}`, srcLine, 0, 0, false, true);
            if (err) return err;
          }
          return null;
        }
      }
    }

    return compileStatement(rawLine, srcLine, 0, 0, false, false);
  };

  for (let i = 0; i < lines.length; i++) {
    const err = compileLine(lines[i], i + 1);
    if (err) return err;
  }

  // Handle unclosed blocks at EOF
  if (blockStyle === "indent" || blockStyle === "section_headers") {
    closeAllBlocks(lines.length, 0);
  } else if (blockStack.length > 0) {
    const closer = blockStyle === "braces" ? closeBlockToken : endKeyword;
    return fail(
      lines.length,
      `Reached the end of your program, but ${blockStack.length} block(s) still need "${closer}" to close.`,
      lines[lines.length - 1] || "",
      `Add "${closer}" on a new line at the end.`
    );
  }

  // Final syntax check on generated JS (without executing it)
  const code = jsLines.join("\n");
  try {
    // eslint-disable-next-line no-new-func
    new Function(
      "__print",
      "__step",
      "__canvas",
      "__story",
      "__data",
      "__audio",
      "__rules",
      "__trace",
      "Math",
      `"use strict";\nlet __line = 1;\nlet __pipe = null;\n${code}`
    );
  } catch (err) {
    return {
      ok: false,
      code,
      lineMap,
      ast,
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
    ast,
    error: null,
  };
}

/**
 * Compile a single interactive REPL line with pre-registered known variable names
 * so references to previously assigned variables resolve to __env["varName"].
 */
export function compileReplLine(line, ir, existingVarNames = []) {
  const trimmed = String(line ?? "").trim();
  if (!trimmed) {
    return {
      ok: true,
      code: "",
      lineMap: {},
      ast: [],
      error: null,
    };
  }
  return compile(trimmed, ir, {
    knownVars: Array.isArray(existingVarNames) ? existingVarNames : [],
  });
}
