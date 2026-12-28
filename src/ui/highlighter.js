/**
 * langbuildX — Dynamic IR-Driven Syntax Highlighter, Autocomplete & Canvas Minimap
 * Strictly zero-dependency ES2022 module (zero hardcoded keywords, Unicode-safe).
 */

const SLOT_RE = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g;
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;
const NUMBER_RE = /^\d+(?:\.\d+)?/;

const TOKEN_COLORS = Object.freeze({
  keyword: "#6ea8fe",
  operator: "#c084fc",
  string: "#4ade80",
  number: "#fbbf24",
  comment: "#64748b",
  variable: "#67e8f9",
  plain: "#94a3b8",
  error: "#ef4444",
});

const VAR_DECL_ACTIONS = new Set([
  "SET_VAR",
  "LIST_NEW",
  "DEFINE_STATE",
  "DATA_LOAD",
  "FUNC_DEF",
]);

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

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

function getIrSyntaxConfig(ir) {
  const meta = ir && typeof ir.meta === "object" ? ir.meta : {};
  const syntax = meta.syntax && typeof meta.syntax === "object" ? meta.syntax : {};
  const blockStyle = syntax.blockStyle || meta.blockStyle || "indent";
  const endKeyword = String(syntax.endKeyword ?? meta.endKeyword ?? "end").trim();
  const commentPrefix = String(meta.commentPrefix ?? "#");
  const caseSensitive = Boolean(meta.caseSensitive);
  const statementSeparator = syntax.statementSeparator || "newline";
  const openBlockToken = String(syntax.openBlockToken ?? "{").trim() || "{";
  const closeBlockToken = String(syntax.closeBlockToken ?? "}").trim() || "}";
  const quotePair = resolveQuotePair(syntax.stringQuotes);
  return {
    blockStyle,
    endKeyword,
    commentPrefix,
    caseSensitive,
    statementSeparator,
    openBlockToken,
    closeBlockToken,
    quotePair,
  };
}

/**
 * Extract literal keyword tokens from active IR rules (zero hardcoded keywords).
 */
function extractKeywords(ir, config) {
  const kwSet = new Set();
  const rules = Array.isArray(ir?.rules) ? ir.rules : [];

  for (const rule of rules) {
    const pattern = typeof rule?.pattern === "string" ? rule.pattern : "";
    if (!pattern) continue;
    const stripped = pattern.replace(SLOT_RE, " ");
    const tokens = stripped.split(/\s+/).filter(Boolean);
    for (const tok of tokens) {
      const cleaned = tok.replace(/^[,:;()[\]{}]+|[,:;()[\]{}]+$/g, "");
      if (cleaned && /[\p{L}\p{N}_]/u.test(cleaned)) {
        kwSet.add(cleaned);
      } else if (cleaned && /[\p{So}\p{Sk}\p{Sm}]/u.test(cleaned)) {
        // Emoji or symbolic keyword tokens used in custom patterns
        kwSet.add(cleaned);
      }
    }
  }

  if (config.blockStyle === "end_keyword" && config.endKeyword) {
    kwSet.add(config.endKeyword);
  }

  return Array.from(kwSet).sort((a, b) => b.length - a.length);
}

/**
 * Extract operator surface strings from active IR operators (longest first).
 */
function extractOperators(ir) {
  const ops = ir && typeof ir.operators === "object" && ir.operators ? ir.operators : {};
  const list = [];
  for (const [key, val] of Object.entries(ops)) {
    const surface = typeof val === "string" ? val.trim() : "";
    if (surface) list.push({ key, surface });
  }
  list.sort((a, b) => b.surface.length - a.surface.length);
  return list;
}

/**
 * Build a lightweight regex matcher for an IR rule pattern (Unicode-safe).
 */
function compilePatternRegex(pattern, caseSensitive) {
  if (typeof pattern !== "string" || !pattern.trim()) return null;
  let reSrc = "^";
  const slotNames = [];
  let lastIdx = 0;
  let match;
  SLOT_RE.lastIndex = 0;

  while ((match = SLOT_RE.exec(pattern)) !== null) {
    if (match.index > lastIdx) {
      const literal = pattern.slice(lastIdx, match.index);
      reSrc += literal.trim().length === 0
        ? "\\s+"
        : escapeRegExp(literal).replace(/\\?\s+/g, "\\s+");
    }
    slotNames.push(match[1]);
    reSrc += "(.+?)";
    lastIdx = SLOT_RE.lastIndex;
  }

  if (lastIdx < pattern.length) {
    const tail = pattern.slice(lastIdx);
    reSrc += tail.trim().length === 0
      ? "\\s*"
      : escapeRegExp(tail).replace(/\\?\s+/g, "\\s+");
  }

  reSrc += "$";
  try {
    return {
      re: new RegExp(reSrc, caseSensitive ? "u" : "iu"),
      slotNames,
    };
  } catch {
    return null;
  }
}

function matchRuleLine(trimmedLine, rules, config) {
  if (!trimmedLine) return null;
  const openTok = config.openBlockToken;
  const closeTok = config.closeBlockToken;

  if (config.blockStyle === "braces" && (trimmedLine === closeTok || trimmedLine === openTok)) {
    return { synthetic: true };
  }
  if (config.blockStyle === "end_keyword" && config.endKeyword) {
    const cmpLine = config.caseSensitive ? trimmedLine : trimmedLine.toLowerCase();
    const cmpEnd = config.caseSensitive ? config.endKeyword : config.endKeyword.toLowerCase();
    if (cmpLine === cmpEnd) return { synthetic: true };
  }

  let candidate = trimmedLine;
  if (config.blockStyle === "braces" && openTok && candidate.endsWith(openTok)) {
    candidate = candidate.slice(0, -openTok.length).trim();
  }
  if (config.blockStyle === "section_headers" && /^\[[^\]]+\]$/.test(candidate)) {
    return { synthetic: true };
  }
  if (config.statementSeparator === "semicolon" && candidate.includes(";")) {
    const parts = candidate.split(";").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1) {
      return parts.every((part) => matchRuleLine(part, rules, { ...config, statementSeparator: "newline" }))
        ? { synthetic: true }
        : null;
    }
  }
  if (config.statementSeparator === "arrow" && candidate.includes("->")) {
    const parts = candidate.split("->").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1) {
      return parts.every((part) => matchRuleLine(part, rules, { ...config, statementSeparator: "newline" }))
        ? { synthetic: true }
        : null;
    }
  }

  for (const entry of rules) {
    if (!entry.compiled) continue;
    const m = entry.compiled.re.exec(candidate);
    if (m) {
      const slots = {};
      for (let i = 0; i < entry.compiled.slotNames.length; i++) {
        slots[entry.compiled.slotNames[i]] = (m[i + 1] ?? "").trim();
      }
      return { rule: entry.rule, slots };
    }
  }
  return null;
}

function buildCompiledRules(ir, config) {
  const rules = Array.isArray(ir?.rules) ? ir.rules : [];
  return rules
    .map((rule) => ({
      rule,
      compiled: compilePatternRegex(rule?.pattern, config.caseSensitive),
    }))
    .filter((item) => item.compiled !== null);
}

/**
 * Scan the file for declared variables/identifiers using active IR rules.
 */
function extractDeclaredVariables(code, compiledRules, config) {
  const vars = new Set();
  const lines = String(code ?? "").split(/\r?\n/);

  for (const line of lines) {
    const trimmed = stripInlineComment(line, config.commentPrefix, config.quotePair).trim();
    if (!trimmed) continue;
    const matched = matchRuleLine(trimmed, compiledRules, config);
    if (!matched || !matched.rule || !VAR_DECL_ACTIONS.has(matched.rule.action)) continue;
    const nameRaw = matched.slots.name || matched.slots.var || matched.slots.variable || matched.slots.id || "";
    const clean = String(nameRaw).trim().split(/\s+/)[0];
    if (clean && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(clean)) {
      vars.add(clean);
    }
  }

  return Array.from(vars).sort((a, b) => b.length - a.length);
}

function findCommentIndex(line, commentPrefix, quotePair) {
  if (!commentPrefix) return -1;
  let inStdQuote = null;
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
    if (inStdQuote) {
      if (ch === "\\" && i + 1 < line.length) {
        i += 1;
      } else if (ch === inStdQuote) {
        inStdQuote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStdQuote = ch;
      continue;
    }
    if (openQ && line.startsWith(openQ, i)) {
      inCustomQuote = true;
      i += openQ.length - 1;
      continue;
    }
    if (line.startsWith(commentPrefix, i)) {
      return i;
    }
  }
  return -1;
}

function stripInlineComment(line, commentPrefix, quotePair) {
  const idx = findCommentIndex(line, commentPrefix, quotePair);
  return idx >= 0 ? line.slice(0, idx) : line;
}

function hasBoundary(line, start, end, token) {
  const firstIsWord = WORD_CHAR_RE.test(token[0] || "");
  const lastIsWord = WORD_CHAR_RE.test(token[token.length - 1] || "");
  if (firstIsWord && start > 0 && WORD_CHAR_RE.test(line[start - 1])) {
    return false;
  }
  if (lastIsWord && end < line.length && WORD_CHAR_RE.test(line[end])) {
    return false;
  }
  return true;
}

function matchesAt(line, pos, target, caseSensitive) {
  if (pos + target.length > line.length) return false;
  const slice = line.slice(pos, pos + target.length);
  if (caseSensitive) return slice === target;
  return slice.toLowerCase() === target.toLowerCase();
}

/**
 * Tokenize a single line into [{ type, text }] tokens with zero HTML injection risk.
 */
function tokenizeLine(line, keywords, operators, variables, config) {
  const tokens = [];
  const commentIdx = findCommentIndex(line, config.commentPrefix, config.quotePair);
  const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : "";
  const openQ = config.quotePair ? config.quotePair[0] : null;
  const closeQ = config.quotePair ? config.quotePair[1] : null;

  let i = 0;
  let plainBuf = "";
  const flushPlain = () => {
    if (plainBuf) {
      tokens.push({ type: "plain", text: plainBuf });
      plainBuf = "";
    }
  };

  while (i < codePart.length) {
    const ch = codePart[i];

    // Standard string literals ("..." or '...')
    if (ch === '"' || ch === "'") {
      flushPlain();
      const quote = ch;
      let j = i + 1;
      while (j < codePart.length) {
        if (codePart[j] === "\\" && j + 1 < codePart.length) {
          j += 2;
          continue;
        }
        if (codePart[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      tokens.push({ type: "string", text: codePart.slice(i, j) });
      i = j;
      continue;
    }

    // Custom quote pair (e.g. «...»)
    if (openQ && codePart.startsWith(openQ, i)) {
      flushPlain();
      let j = i + openQ.length;
      while (j < codePart.length) {
        if (codePart[j] === "\\" && j + 1 < codePart.length) {
          j += 2;
          continue;
        }
        if (closeQ && codePart.startsWith(closeQ, j)) {
          j += closeQ.length;
          break;
        }
        j += 1;
      }
      tokens.push({ type: "string", text: codePart.slice(i, j) });
      i = j;
      continue;
    }

    // Operators (longest first, Unicode-safe boundary check)
    let matchedOp = null;
    for (const op of operators) {
      if (
        matchesAt(codePart, i, op.surface, config.caseSensitive)
        && hasBoundary(codePart, i, i + op.surface.length, op.surface)
      ) {
        matchedOp = op.surface;
        break;
      }
    }
    if (matchedOp) {
      flushPlain();
      tokens.push({ type: "operator", text: codePart.slice(i, i + matchedOp.length) });
      i += matchedOp.length;
      continue;
    }

    // Keywords derived dynamically from IR rules
    let matchedKw = null;
    for (const kw of keywords) {
      if (
        matchesAt(codePart, i, kw, config.caseSensitive)
        && hasBoundary(codePart, i, i + kw.length, kw)
      ) {
        matchedKw = kw;
        break;
      }
    }
    if (matchedKw) {
      flushPlain();
      tokens.push({ type: "keyword", text: codePart.slice(i, i + matchedKw.length) });
      i += matchedKw.length;
      continue;
    }

    // Numbers
    if (i === 0 || !WORD_CHAR_RE.test(codePart[i - 1])) {
      const numMatch = NUMBER_RE.exec(codePart.slice(i));
      if (numMatch) {
        const end = i + numMatch[0].length;
        if (end >= codePart.length || !WORD_CHAR_RE.test(codePart[end])) {
          flushPlain();
          tokens.push({ type: "number", text: numMatch[0] });
          i = end;
          continue;
        }
      }
    }

    // Declared variables
    let matchedVar = null;
    for (const v of variables) {
      if (
        matchesAt(codePart, i, v, true)
        && hasBoundary(codePart, i, i + v.length, v)
      ) {
        matchedVar = v;
        break;
      }
    }
    if (matchedVar) {
      flushPlain();
      tokens.push({ type: "variable", text: codePart.slice(i, i + matchedVar.length) });
      i += matchedVar.length;
      continue;
    }

    plainBuf += ch;
    i += 1;
  }

  flushPlain();
  if (commentPart) {
    tokens.push({ type: "comment", text: commentPart });
  }
  return tokens;
}

function tokenClass(type) {
  switch (type) {
    case "keyword": return "hl-keyword";
    case "operator": return "hl-operator";
    case "string": return "hl-string";
    case "number": return "hl-number";
    case "comment": return "hl-comment";
    case "variable": return "hl-var";
    default: return "";
  }
}

/**
 * Dynamically highlight custom-language code directly from the active IR.
 * Always escapes HTML safely first. Marks explicit errorLine or unrecognized
 * non-empty non-comment lines with .hl-error.
 */
export function highlightCodeHTML(code, ir, { errorLine = null } = {}) {
  const source = String(code ?? "");
  const config = getIrSyntaxConfig(ir);
  const keywords = extractKeywords(ir, config);
  const operators = extractOperators(ir);
  const compiledRules = buildCompiledRules(ir, config);
  const variables = extractDeclaredVariables(source, compiledRules, config);

  const lines = source.split(/\r?\n/);
  const renderedLines = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const rawLine = lines[idx];
    const trimmedCode = stripInlineComment(rawLine, config.commentPrefix, config.quotePair).trim();
    const isUnrecognized = compiledRules.length > 0
      && trimmedCode.length > 0
      && !matchRuleLine(trimmedCode, compiledRules, config);
    const isError = errorLine === lineNum || isUnrecognized;

    const tokens = tokenizeLine(rawLine, keywords, operators, variables, config);
    const innerHtml = tokens
      .map((tok) => {
        const escaped = escapeHtml(tok.text);
        const cls = tokenClass(tok.type);
        return cls ? `<span class="${cls}">${escaped}</span>` : escaped;
      })
      .join("");

    if (isError) {
      renderedLines.push(`<span class="hl-line hl-error">${innerHtml}</span>`);
    } else {
      renderedLines.push(`<span class="hl-line">${innerHtml}</span>`);
    }
  }

  return renderedLines.join("\n");
}

function extractCursorPrefix(code, cursorPos) {
  const text = String(code ?? "");
  const pos = Math.max(0, Math.min(text.length, Number.isFinite(cursorPos) ? cursorPos : text.length));
  let start = pos;
  while (start > 0 && /[\p{L}\p{N}_]/u.test(text[start - 1])) {
    start -= 1;
  }
  return text.slice(start, pos);
}

/**
 * Return ranked autocomplete suggestions derived dynamically from active IR rules,
 * custom operators, and declared variables in the current file.
 */
export function getAutocompleteSuggestions(code, cursorPos, ir) {
  const source = String(code ?? "");
  const config = getIrSyntaxConfig(ir);
  const compiledRules = buildCompiledRules(ir, config);
  const variables = extractDeclaredVariables(source, compiledRules, config);
  const operators = extractOperators(ir);
  const rules = Array.isArray(ir?.rules) ? ir.rules : [];

  const prefix = extractCursorPrefix(source, cursorPos);
  const prefixLower = prefix.toLowerCase();

  const candidates = [];
  const seen = new Set();

  for (const rule of rules) {
    const pattern = typeof rule?.pattern === "string" ? rule.pattern.trim() : "";
    if (!pattern) continue;
    const key = `rule:${pattern}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      label: pattern,
      insertText: pattern,
      kind: "rule",
      detail: String(rule.description || rule.action || "Rule"),
    });
  }

  for (const op of operators) {
    const key = `op:${op.surface}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      label: op.surface,
      insertText: op.surface,
      kind: "operator",
      detail: `Operator (${op.key})`,
    });
  }

  for (const v of variables) {
    const key = `var:${v}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      label: v,
      insertText: v,
      kind: "variable",
      detail: "Variable",
    });
  }

  const scored = [];
  for (const item of candidates) {
    if (!prefix) {
      scored.push({
        item,
        score: item.kind === "rule" ? 30 : item.kind === "variable" ? 20 : 10,
      });
      continue;
    }

    const labelLower = item.label.toLowerCase();
    let score = 0;
    if (item.label.startsWith(prefix)) {
      score = 120;
    } else if (labelLower.startsWith(prefixLower)) {
      score = 100;
    } else if (labelLower.includes(prefixLower)) {
      const idx = labelLower.indexOf(prefixLower);
      score = 70 - Math.min(idx, 30);
    }

    if (score > 0) {
      if (item.kind === "rule") score += 6;
      else if (item.kind === "variable") score += 4;
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
  return scored.slice(0, 18).map((entry) => entry.item);
}

/**
 * Render a crisp lightweight Canvas minimap with colored token bars, active line highlight,
 * breakpoint ticks, and error ticks.
 */
export function renderMinimap(
  canvasEl,
  code,
  ir,
  { activeLine = 1, errorLine = null, breakpoints = new Set() } = {},
) {
  if (!canvasEl || typeof canvasEl.getContext !== "function") return;
  const ctx = canvasEl.getContext("2d");
  if (!ctx) return;

  const dpr = (typeof window !== "undefined" && window.devicePixelRatio) ? window.devicePixelRatio : 1;
  const cssWidth = canvasEl.clientWidth || Number(canvasEl.getAttribute("width")) || 88;
  const cssHeight = canvasEl.clientHeight || Number(canvasEl.getAttribute("height")) || 360;
  const targetW = Math.max(1, Math.round(cssWidth * dpr));
  const targetH = Math.max(1, Math.round(cssHeight * dpr));

  if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
    canvasEl.width = targetW;
    canvasEl.height = targetH;
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  const source = String(code ?? "");
  const config = getIrSyntaxConfig(ir);
  const keywords = extractKeywords(ir, config);
  const operators = extractOperators(ir);
  const compiledRules = buildCompiledRules(ir, config);
  const variables = extractDeclaredVariables(source, compiledRules, config);

  const lines = source.split(/\r?\n/);
  const rowStep = Math.max(2, Math.min(4, cssHeight / Math.max(lines.length, 40)));
  const barHeight = Math.max(1.5, rowStep - 1);
  const charW = 1.6;
  const padLeft = 8;
  const maxX = cssWidth - 6;

  const bpSet = breakpoints instanceof Set
    ? breakpoints
    : new Set(Array.isArray(breakpoints) ? breakpoints : []);

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const y = i * rowStep + 2;
    if (y > cssHeight) break;

    const rawLine = lines[i];
    const trimmedCode = stripInlineComment(rawLine, config.commentPrefix, config.quotePair).trim();
    const isUnrecognized = compiledRules.length > 0
      && trimmedCode.length > 0
      && !matchRuleLine(trimmedCode, compiledRules, config);
    const isError = errorLine === lineNum || isUnrecognized;

    if (lineNum === activeLine) {
      ctx.fillStyle = "rgba(110, 168, 254, 0.2)";
      ctx.fillRect(0, y - 0.5, cssWidth, rowStep + 0.5);
    }

    if (bpSet.has(lineNum)) {
      ctx.fillStyle = TOKEN_COLORS.error;
      ctx.fillRect(2, y, 3.5, Math.max(2.5, barHeight));
    }

    if (isError) {
      ctx.fillStyle = TOKEN_COLORS.error;
      ctx.fillRect(cssWidth - 4, y, 3, Math.max(2.5, barHeight));
    }

    if (!rawLine.trim()) continue;

    const tokens = tokenizeLine(rawLine, keywords, operators, variables, config);
    let x = padLeft;
    for (const tok of tokens) {
      if (x >= maxX) break;
      const w = Math.min(maxX - x, tok.text.length * charW);
      if (tok.text.trim().length > 0) {
        ctx.fillStyle = isError && tok.type === "plain"
          ? TOKEN_COLORS.error
          : (TOKEN_COLORS[tok.type] || TOKEN_COLORS.plain);
        ctx.globalAlpha = tok.type === "plain" ? 0.45 : 0.85;
        ctx.fillRect(x, y, Math.max(1.5, w), barHeight);
      }
      x += tok.text.length * charW;
    }
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}
