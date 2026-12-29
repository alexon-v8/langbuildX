/**
 * langbuildX — Dynamic Manifest-Driven Syntax Highlighter, Autocomplete & Minimap
 * Strictly zero-dependency ES2022 module (zero hardcoded keywords, Unicode-safe).
 * Reads syntax tokens dynamically from language.manifest.json (`manifest.syntax`
 * and `manifest.snippets`).
 */

const NUMBER_RE = /^\d+(?:\.\d+)?/;
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

const TOKEN_COLORS = Object.freeze({
  keyword: "#6ea8fe",
  type: "#c084fc",
  builtin: "#67e8f9",
  operator: "#f472b6",
  string: "#4ade80",
  number: "#fbbf24",
  comment: "#64748b",
  plain: "#94a3b8",
  error: "#ef4444",
});

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cleanStringList(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const s = String(item ?? "").trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out.sort((a, b) => b.length - a.length);
}

function normalizeManifestSyntax(manifestOrBundle) {
  const m =
    manifestOrBundle?.manifest && typeof manifestOrBundle.manifest === "object"
      ? manifestOrBundle.manifest
      : manifestOrBundle && typeof manifestOrBundle === "object"
        ? manifestOrBundle
        : {};
  const syn = m.syntax && typeof m.syntax === "object" ? m.syntax : {};
  const commentPrefix = typeof syn.commentPrefix === "string" ? syn.commentPrefix : "";
  const keywords = cleanStringList(syn.keywords);
  const types = cleanStringList(syn.types);
  const builtins = cleanStringList(syn.builtins);
  const operators = cleanStringList(syn.operators);
  const stringDelimiters = Array.isArray(syn.stringDelimiters)
    ? syn.stringDelimiters.map((d) => String(d ?? "")).filter(Boolean)
    : ['"', "'"];
  const snippets = Array.isArray(m.snippets) ? m.snippets : [];
  return { commentPrefix, keywords, types, builtins, operators, stringDelimiters, snippets };
}

function isWordBoundaryBefore(line, idx) {
  if (idx <= 0) return true;
  return !WORD_CHAR_RE.test(line[idx - 1]);
}

function isWordBoundaryAfter(line, endIdx) {
  if (endIdx >= line.length) return true;
  return !WORD_CHAR_RE.test(line[endIdx]);
}

function matchWordToken(line, idx, list) {
  for (const word of list) {
    if (!line.startsWith(word, idx)) continue;
    const end = idx + word.length;
    const startsWord = WORD_CHAR_RE.test(word[0]);
    const endsWord = WORD_CHAR_RE.test(word[word.length - 1]);
    if (startsWord && !isWordBoundaryBefore(line, idx)) continue;
    if (endsWord && !isWordBoundaryAfter(line, end)) continue;
    return word;
  }
  return null;
}

function matchStringLiteral(line, idx, delimiters) {
  for (const delim of delimiters) {
    if (delim.length === 1) {
      if (line[idx] === delim) {
        let j = idx + 1;
        while (j < line.length) {
          if (line[j] === "\\" && j + 1 < line.length) {
            j += 2;
            continue;
          }
          if (line[j] === delim) {
            return line.slice(idx, j + 1);
          }
          j += 1;
        }
        return line.slice(idx);
      }
    } else if (delim.length === 2 && line[idx] === delim[0]) {
      const close = delim[1];
      let j = idx + 1;
      while (j < line.length) {
        if (line[j] === "\\" && j + 1 < line.length) {
          j += 2;
          continue;
        }
        if (line[j] === close) {
          return line.slice(idx, j + 1);
        }
        j += 1;
      }
      return line.slice(idx);
    } else if (delim.length > 0 && line.startsWith(delim, idx)) {
      const closeIdx = line.indexOf(delim, idx + delim.length);
      return closeIdx >= 0 ? line.slice(idx, closeIdx + delim.length) : line.slice(idx);
    }
  }
  return null;
}

function tokenizeLine(line, syn) {
  const tokens = [];
  let i = 0;

  while (i < line.length) {
    // 1. Line comment
    if (syn.commentPrefix && line.startsWith(syn.commentPrefix, i)) {
      tokens.push({ type: "comment", text: line.slice(i) });
      break;
    }

    // 2. String literal
    const strTok = matchStringLiteral(line, i, syn.stringDelimiters);
    if (strTok) {
      tokens.push({ type: "string", text: strTok });
      i += strTok.length;
      continue;
    }

    // 3. Number literal (when at word boundary)
    if (isWordBoundaryBefore(line, i)) {
      const numMatch = NUMBER_RE.exec(line.slice(i));
      if (numMatch && isWordBoundaryAfter(line, i + numMatch[0].length)) {
        tokens.push({ type: "number", text: numMatch[0] });
        i += numMatch[0].length;
        continue;
      }
    }

    // 4. Keywords
    const kw = matchWordToken(line, i, syn.keywords);
    if (kw) {
      tokens.push({ type: "keyword", text: kw });
      i += kw.length;
      continue;
    }

    // 5. Types
    const ty = matchWordToken(line, i, syn.types);
    if (ty) {
      tokens.push({ type: "type", text: ty });
      i += ty.length;
      continue;
    }

    // 6. Builtins
    const bi = matchWordToken(line, i, syn.builtins);
    if (bi) {
      tokens.push({ type: "builtin", text: bi });
      i += bi.length;
      continue;
    }

    // 7. Operators
    const op = matchWordToken(line, i, syn.operators);
    if (op) {
      tokens.push({ type: "operator", text: op });
      i += op.length;
      continue;
    }

    // 8. Plain text char (coalesce contiguous plain chars)
    const ch = line[i];
    if (tokens.length > 0 && tokens[tokens.length - 1].type === "plain") {
      tokens[tokens.length - 1].text += ch;
    } else {
      tokens.push({ type: "plain", text: ch });
    }
    i += 1;
  }

  return tokens;
}

/**
 * Highlight source code dynamically from `manifest.syntax`.
 * Always escapes HTML entities safely.
 */
export function highlightCodeHTML(code, manifest, { errorLine = null } = {}) {
  const syn = normalizeManifestSyntax(manifest);
  const lines = String(code ?? "").split(/\r?\n/);
  const renderedLines = [];

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const tokens = tokenizeLine(lines[i], syn);
    const innerHtml = tokens
      .map((tok) => {
        const escaped = escapeHtml(tok.text);
        if (tok.type === "plain") return escaped;
        return `<span class="hl-${tok.type}">${escaped}</span>`;
      })
      .join("");

    if (errorLine === lineNum) {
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
 * Return ranked autocomplete suggestions derived dynamically from
 * manifest.snippets, manifest.syntax.keywords, types, builtins, and operators.
 */
export function getAutocompleteSuggestions(code, cursorPos, manifest) {
  const source = String(code ?? "");
  const syn = normalizeManifestSyntax(manifest);
  const prefix = extractCursorPrefix(source, cursorPos);
  const prefixLower = prefix.toLowerCase();

  const candidates = [];
  const seen = new Set();

  const add = (label, insertText, kind, detail) => {
    const l = String(label ?? "").trim();
    if (!l) return;
    const key = `${kind}:${l}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ label: l, insertText: String(insertText ?? l), kind, detail: String(detail ?? kind) });
  };

  for (const s of syn.snippets) {
    if (!s || typeof s !== "object") continue;
    add(s.pattern || s.title, s.insertText || s.pattern || "", "snippet", s.description || s.title || "Snippet");
  }
  for (const kw of syn.keywords) add(kw, kw, "keyword", "Keyword");
  for (const ty of syn.types) add(ty, ty, "type", "Type");
  for (const bi of syn.builtins) add(bi, bi, "builtin", "Built-in");
  for (const op of syn.operators) add(op, op, "operator", "Operator");

  const scored = [];
  for (const item of candidates) {
    if (!prefix) {
      const base =
        item.kind === "snippet" ? 40 :
        item.kind === "keyword" ? 30 :
        item.kind === "builtin" ? 25 :
        item.kind === "type" ? 20 : 10;
      scored.push({ item, score: base });
      continue;
    }

    const labelLower = item.label.toLowerCase();
    let score = 0;
    if (item.label.startsWith(prefix)) score = 120;
    else if (labelLower.startsWith(prefixLower)) score = 100;
    else if (labelLower.includes(prefixLower)) score = 70 - Math.min(labelLower.indexOf(prefixLower), 30);

    if (score > 0) {
      if (item.kind === "snippet") score += 6;
      else if (item.kind === "keyword") score += 4;
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
  return scored.slice(0, 18).map((entry) => entry.item);
}

/**
 * Render a lightweight Canvas minimap using manifest.syntax tokens.
 */
export function renderMinimap(
  canvasEl,
  code,
  manifest,
  { activeLine = 1, errorLine = null, breakpoints = new Set() } = {}
) {
  if (!canvasEl || typeof canvasEl.getContext !== "function") return;
  const ctx = canvasEl.getContext("2d");
  if (!ctx) return;

  const dpr = typeof window !== "undefined" && window.devicePixelRatio ? window.devicePixelRatio : 1;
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

  const syn = normalizeManifestSyntax(manifest);
  const lines = String(code ?? "").split(/\r?\n/);
  const rowStep = Math.max(2, Math.min(4, cssHeight / Math.max(lines.length, 40)));
  const barHeight = Math.max(1.5, rowStep - 1);
  const charW = 1.6;
  const padLeft = 8;
  const maxX = cssWidth - 6;

  const bpSet =
    breakpoints instanceof Set
      ? breakpoints
      : new Set(Array.isArray(breakpoints) ? breakpoints : []);

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const y = i * rowStep + 2;
    if (y > cssHeight) break;

    const rawLine = lines[i];
    if (lineNum === activeLine) {
      ctx.fillStyle = "rgba(110, 168, 254, 0.2)";
      ctx.fillRect(0, y - 0.5, cssWidth, rowStep + 0.5);
    }
    if (bpSet.has(lineNum)) {
      ctx.fillStyle = TOKEN_COLORS.error;
      ctx.fillRect(2, y, 3.5, Math.max(2.5, barHeight));
    }
    if (errorLine === lineNum) {
      ctx.fillStyle = TOKEN_COLORS.error;
      ctx.fillRect(cssWidth - 4, y, 3, Math.max(2.5, barHeight));
    }
    if (!rawLine.trim()) continue;

    const tokens = tokenizeLine(rawLine, syn);
    let x = padLeft;
    for (const tok of tokens) {
      if (x >= maxX) break;
      const w = Math.min(maxX - x, tok.text.length * charW);
      if (tok.text.trim().length > 0) {
        ctx.fillStyle = TOKEN_COLORS[tok.type] || TOKEN_COLORS.plain;
        ctx.globalAlpha = tok.type === "plain" ? 0.45 : 0.85;
        ctx.fillRect(x, y, Math.max(1.5, w), barHeight);
      }
      x += tok.text.length * charW;
    }
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}
