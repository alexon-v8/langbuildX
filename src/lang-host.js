/**
 * langbuildX — Generic Language Bundle Host Schema, Validator & Sanitizer (v2.0)
 * Strictly zero-dependency ES2022 module.
 */

export const MANIFEST_SCHEMA_VERSION = "2.0";

export const REQUIRED_BUNDLE_FILES = Object.freeze([
  "language.manifest.json",
  "lang/compiler.js",
  "lang/runtime.js",
  "tests.json",
]);

export const VIEW_TYPES = Object.freeze([
  "cards",
  "table",
  "track",
  "grid",
  "svg",
  "controls",
]);

export const SVG_ALLOWED_TAGS = Object.freeze([
  "rect",
  "circle",
  "line",
  "path",
  "text",
  "polygon",
]);

export const SVG_ALLOWED_ATTRS = Object.freeze([
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "width",
  "height",
  "rx",
  "ry",
  "cx",
  "cy",
  "r",
  "d",
  "points",
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "transform",
  "text-anchor",
  "dominant-baseline",
  "font-size",
  "font-family",
  "font-weight",
  "dx",
  "dy",
  "id",
]);

const SVG_TAG_SET = new Set(SVG_ALLOWED_TAGS);
const SVG_ATTR_SET = new Set(SVG_ALLOWED_ATTRS);

const SANITIZE_CAPS = Object.freeze({
  maxCards: 100,
  maxRows: 500,
  maxColumns: 50,
  maxTrackSteps: 256,
  maxGridRows: 64,
  maxGridCols: 64,
  maxSvgElements: 500,
  maxControls: 40,
  maxStringLen: 4096,
  maxTextLen: 500,
  maxAttrLen: 1024,
});

const UNSAFE_URI_RE = /(?:^|\s)(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/i;
const SAFE_TRANSFORM_RE = /^[a-zA-Z0-9\s,.\-+()]*$/;
const SAFE_FILE_EXT_RE = /^[a-z0-9][a-z0-9_-]{0,15}$/i;
const SAFE_ENTRY_PATH_RE = /^[a-zA-Z0-9._/-]+$/;

function clampString(val, maxLen = SANITIZE_CAPS.maxStringLen) {
  const s = String(val ?? "");
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function isPlainObject(val) {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function toStringArray(val, maxItems = 200) {
  if (!Array.isArray(val)) return [];
  const out = [];
  for (let i = 0; i < val.length && out.length < maxItems; i++) {
    if (typeof val[i] === "string") out.push(val[i]);
  }
  return out;
}

function finiteNumber(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function inferFileLanguage(name) {
  const lower = String(name ?? "").toLowerCase();
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "javascript";
  if (lower.endsWith(".md") || lower.endsWith(".txt")) return "text";
  if (lower.endsWith(".html")) return "html";
  if (lower.endsWith(".css")) return "css";
  return "text";
}

/**
 * Strip ES module `export` statements at line starts without touching
 * strings, template literals, or comments.
 */
export function stripModuleExports(source) {
  const code = String(source ?? "");
  const out = [];
  let i = 0;
  const len = code.length;
  let atLineStart = true;

  const isIdentStart = (ch) => /[A-Za-z_$]/.test(ch);
  const readWord = (pos) => {
    let end = pos;
    while (end < len && /[A-Za-z0-9_$]/.test(code[end])) end++;
    return { word: code.slice(pos, end), end };
  };
  const skipHorizontalWs = (pos) => {
    let p = pos;
    while (p < len && (code[p] === " " || code[p] === "\t")) p++;
    return p;
  };
  const skipWsAndComments = (pos) => {
    let p = pos;
    while (p < len) {
      const c = code[p];
      if (c === " " || c === "\t" || c === "\r" || c === "\n") {
        p++;
      } else if (c === "/" && code[p + 1] === "/") {
        p += 2;
        while (p < len && code[p] !== "\n") p++;
      } else if (c === "/" && code[p + 1] === "*") {
        p += 2;
        while (p < len && !(code[p] === "*" && code[p + 1] === "/")) p++;
        p = Math.min(len, p + 2);
      } else {
        break;
      }
    }
    return p;
  };

  while (i < len) {
    const ch = code[i];

    // Line comment
    if (ch === "/" && code[i + 1] === "/") {
      const start = i;
      i += 2;
      while (i < len && code[i] !== "\n") i++;
      out.push(code.slice(start, i));
      continue;
    }

    // Block comment
    if (ch === "/" && code[i + 1] === "*") {
      const start = i;
      i += 2;
      while (i < len && !(code[i] === "*" && code[i + 1] === "/")) i++;
      i = Math.min(len, i + 2);
      const seg = code.slice(start, i);
      out.push(seg);
      if (seg.includes("\n")) atLineStart = false;
      continue;
    }

    // Single or double quoted string
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i++;
      while (i < len) {
        if (code[i] === "\\") {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      out.push(code.slice(start, i));
      atLineStart = false;
      continue;
    }

    // Template literal
    if (ch === "`") {
      const start = i;
      i++;
      while (i < len) {
        if (code[i] === "\\") {
          i += 2;
          continue;
        }
        if (code[i] === "`") {
          i++;
          break;
        }
        i++;
      }
      out.push(code.slice(start, i));
      atLineStart = false;
      continue;
    }

    if (ch === "\n") {
      out.push(ch);
      i++;
      atLineStart = true;
      continue;
    }

    if (ch === "\r") {
      out.push(ch);
      i++;
      continue;
    }

    if (atLineStart && (ch === " " || ch === "\t")) {
      out.push(ch);
      i++;
      continue;
    }

    if (atLineStart && isIdentStart(ch)) {
      const { word, end } = readWord(i);
      if (word === "export") {
        let p = skipHorizontalWs(end);
        const nextCh = code[p];

        // export default ...
        const nextTok = isIdentStart(nextCh || "") ? readWord(p) : null;
        if (nextTok && nextTok.word === "default") {
          let afterDefault = skipWsAndComments(nextTok.end);
          const afterTok = isIdentStart(code[afterDefault] || "") ? readWord(afterDefault) : null;
          if (afterTok && (afterTok.word === "function" || afterTok.word === "async" || afterTok.word === "class")) {
            i = afterDefault;
            atLineStart = false;
            continue;
          }
          // Replace `export default <expr>` with `const __lbxDefaultExport = <expr>`
          out.push("/* export default */ ");
          i = afterDefault;
          atLineStart = false;
          continue;
        }

        // export { a, b as c };  (single- or multi-line)
        if (nextCh === "{") {
          let closeIdx = p + 1;
          while (closeIdx < len && code[closeIdx] !== "}") closeIdx++;
          if (closeIdx < len && code[closeIdx] === "}") {
            closeIdx++;
            const afterClose = skipHorizontalWs(closeIdx);
            if (code[afterClose] === ";") closeIdx = afterClose + 1;
            // Preserve newlines so line numbers stay aligned
            const skipped = code.slice(i, closeIdx);
            const newlines = skipped.match(/\n/g);
            if (newlines) out.push("\n".repeat(newlines.length));
            i = closeIdx;
            atLineStart = false;
            continue;
          }
        }

        // export function / export async function / export class / export const / export let / export var
        if (
          nextTok &&
          (nextTok.word === "function" ||
            nextTok.word === "async" ||
            nextTok.word === "class" ||
            nextTok.word === "const" ||
            nextTok.word === "let" ||
            nextTok.word === "var")
        ) {
          i = p;
          atLineStart = false;
          continue;
        }
      }
      out.push(word);
      i = end;
      atLineStart = false;
      continue;
    }

    out.push(ch);
    i++;
    atLineStart = false;
  }

  return out.join("");
}

/**
 * Validate a language.manifest.json object against schema version "2.0".
 * Returns { valid, errors, manifest }.
 */
export function validateManifest(manifest) {
  const errors = [];
  if (!isPlainObject(manifest)) {
    return {
      valid: false,
      errors: ["Manifest must be a JSON object."],
      manifest: null,
    };
  }

  if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
    errors.push(
      `manifest.schemaVersion must be "${MANIFEST_SCHEMA_VERSION}" (got ${JSON.stringify(manifest.schemaVersion)}).`
    );
  }

  if (typeof manifest.name !== "string" || !manifest.name.trim()) {
    errors.push("manifest.name must be a non-empty string.");
  }

  if (manifest.domain !== undefined && typeof manifest.domain !== "string") {
    errors.push("manifest.domain must be a string.");
  }

  if (manifest.description !== undefined && typeof manifest.description !== "string") {
    errors.push("manifest.description must be a string.");
  }

  const fileExt = typeof manifest.fileExt === "string" ? manifest.fileExt.trim().replace(/^\./, "") : "";
  if (!fileExt || !SAFE_FILE_EXT_RE.test(fileExt)) {
    errors.push("manifest.fileExt must be a simple alphanumeric file extension (e.g. \"txt\").");
  }

  const entryFile = typeof manifest.entryFile === "string" ? manifest.entryFile.trim() : "";
  if (
    !entryFile ||
    !SAFE_ENTRY_PATH_RE.test(entryFile) ||
    entryFile.includes("..") ||
    entryFile.startsWith("/")
  ) {
    errors.push("manifest.entryFile must be a safe relative file path (e.g. \"main.txt\").");
  }

  if (manifest.interactive !== undefined && typeof manifest.interactive !== "boolean") {
    errors.push("manifest.interactive must be a boolean.");
  }

  const rawSyntax = manifest.syntax;
  if (rawSyntax !== undefined && !isPlainObject(rawSyntax)) {
    errors.push("manifest.syntax must be an object.");
  }
  const syntaxObj = isPlainObject(rawSyntax) ? rawSyntax : {};
  const checkStrArray = (key) => {
    if (syntaxObj[key] !== undefined && !Array.isArray(syntaxObj[key])) {
      errors.push(`manifest.syntax.${key} must be an array of strings.`);
    } else if (Array.isArray(syntaxObj[key]) && syntaxObj[key].some((x) => typeof x !== "string")) {
      errors.push(`manifest.syntax.${key} must contain only strings.`);
    }
  };
  if (syntaxObj.commentPrefix !== undefined && typeof syntaxObj.commentPrefix !== "string") {
    errors.push("manifest.syntax.commentPrefix must be a string.");
  }
  checkStrArray("keywords");
  checkStrArray("types");
  checkStrArray("builtins");
  checkStrArray("operators");
  checkStrArray("stringDelimiters");

  const snippets = [];
  if (manifest.snippets !== undefined) {
    if (!Array.isArray(manifest.snippets)) {
      errors.push("manifest.snippets must be an array.");
    } else {
      manifest.snippets.forEach((sn, idx) => {
        if (!isPlainObject(sn)) {
          errors.push(`manifest.snippets[${idx}] must be an object.`);
          return;
        }
        if (typeof sn.title !== "string" || !sn.title.trim()) {
          errors.push(`manifest.snippets[${idx}].title must be a non-empty string.`);
        }
        if (sn.pattern !== undefined && typeof sn.pattern !== "string") {
          errors.push(`manifest.snippets[${idx}].pattern must be a string.`);
        }
        if (typeof sn.insertText !== "string") {
          errors.push(`manifest.snippets[${idx}].insertText must be a string.`);
        }
        if (sn.description !== undefined && typeof sn.description !== "string") {
          errors.push(`manifest.snippets[${idx}].description must be a string.`);
        }
        snippets.push({
          title: typeof sn.title === "string" ? sn.title.trim() : "",
          pattern: typeof sn.pattern === "string" ? sn.pattern : "",
          insertText: typeof sn.insertText === "string" ? sn.insertText : "",
          description: typeof sn.description === "string" ? sn.description : "",
        });
      });
    }
  }

  if (manifest.docsMarkdown !== undefined && typeof manifest.docsMarkdown !== "string") {
    errors.push("manifest.docsMarkdown must be a string.");
  }

  const normalized = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    name: typeof manifest.name === "string" ? manifest.name.trim() : "",
    domain: typeof manifest.domain === "string" ? manifest.domain : "general",
    description: typeof manifest.description === "string" ? manifest.description : "",
    fileExt: fileExt || "txt",
    entryFile: entryFile || `main.${fileExt || "txt"}`,
    interactive: Boolean(manifest.interactive),
    syntax: {
      commentPrefix: typeof syntaxObj.commentPrefix === "string" ? syntaxObj.commentPrefix : "//",
      keywords: toStringArray(syntaxObj.keywords),
      types: toStringArray(syntaxObj.types),
      builtins: toStringArray(syntaxObj.builtins),
      operators: toStringArray(syntaxObj.operators),
      stringDelimiters: toStringArray(syntaxObj.stringDelimiters),
    },
    snippets,
    docsMarkdown: typeof manifest.docsMarkdown === "string" ? manifest.docsMarkdown : "",
  };

  if (normalized.syntax.stringDelimiters.length === 0) {
    normalized.syntax.stringDelimiters = ['"', "'"];
  }

  return {
    valid: errors.length === 0,
    errors,
    manifest: normalized,
  };
}

/**
 * Validate a tests.json array.
 * Returns { valid, errors, tests }.
 */
export function validateTests(tests) {
  const errors = [];
  if (!Array.isArray(tests)) {
    return {
      valid: false,
      errors: ["tests.json must be a JSON array."],
      tests: [],
    };
  }

  const normalized = [];
  tests.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      errors.push(`tests[${idx}] must be an object.`);
      return;
    }
    if (typeof item.name !== "string" || !item.name.trim()) {
      errors.push(`tests[${idx}].name must be a non-empty string.`);
    }
    if (typeof item.code !== "string") {
      errors.push(`tests[${idx}].code must be a string.`);
    }
    if (item.expectOutput !== undefined && !Array.isArray(item.expectOutput)) {
      errors.push(`tests[${idx}].expectOutput must be an array.`);
    }
    if (item.expectViews !== undefined && !Array.isArray(item.expectViews) && typeof item.expectViews !== "number") {
      errors.push(`tests[${idx}].expectViews must be an array or number.`);
    }
    if (item.expectNoError !== undefined && typeof item.expectNoError !== "boolean") {
      errors.push(`tests[${idx}].expectNoError must be a boolean.`);
    }

    const entry = {
      name: typeof item.name === "string" ? item.name.trim() : `Test ${idx + 1}`,
      code: typeof item.code === "string" ? item.code : "",
    };
    if (item.expectOutput !== undefined) entry.expectOutput = item.expectOutput;
    if (item.expectViews !== undefined) entry.expectViews = item.expectViews;
    if (item.expectNoError !== undefined) entry.expectNoError = item.expectNoError;
    normalized.push(entry);
  });

  return {
    valid: errors.length === 0,
    errors,
    tests: normalized,
  };
}

/**
 * Validate a complete language bundle object:
 * { manifest, compilerCode, runtimeCode, tests, files }.
 * Returns { valid, errors }.
 */
export function validateBundle(bundle) {
  const errors = [];
  if (!isPlainObject(bundle)) {
    return {
      valid: false,
      errors: ["Bundle must be a JSON object."],
    };
  }

  const manifestRes = validateManifest(bundle.manifest);
  if (!manifestRes.valid) {
    errors.push(...manifestRes.errors);
  }

  if (typeof bundle.compilerCode !== "string" || !bundle.compilerCode.trim()) {
    errors.push("bundle.compilerCode must be a non-empty string.");
  }

  if (typeof bundle.runtimeCode !== "string" || !bundle.runtimeCode.trim()) {
    errors.push("bundle.runtimeCode must be a non-empty string.");
  }

  const testsRes = validateTests(bundle.tests === undefined ? [] : bundle.tests);
  if (!testsRes.valid) {
    errors.push(...testsRes.errors);
  }

  if (bundle.files !== undefined) {
    if (!isPlainObject(bundle.files)) {
      errors.push("bundle.files must be an object mapping file paths to string contents.");
    } else {
      for (const [k, v] of Object.entries(bundle.files)) {
        if (!k || k.includes("..") || k.includes("\\") || k.startsWith("/")) {
          errors.push(`bundle.files contains invalid path "${k}".`);
        }
        if (typeof v !== "string") {
          errors.push(`bundle.files["${k}"] must be a string.`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Create a domain-agnostic, zero-preset starter language bundle.
 */
export function createEmptySkeleton(options = {}) {
  const name = typeof options.name === "string" && options.name.trim()
    ? options.name.trim()
    : "Untitled Language";
  const fileExt = "txt";
  const entryFile = `main.${fileExt}`;

  const manifest = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    name,
    domain: "general",
    description: "Empty starter language skeleton. Edit lang/compiler.js and lang/runtime.js to define your language.",
    fileExt,
    entryFile,
    interactive: false,
    syntax: {
      commentPrefix: "//",
      keywords: [],
      types: [],
      builtins: [],
      operators: [],
      stringDelimiters: ['"', "'"],
    },
    snippets: [],
    docsMarkdown: "# " + name + "\n\nDefine your syntax in `language.manifest.json`, your compiler in `lang/compiler.js`, and your runtime helpers in `lang/runtime.js`.\n",
  };

  const compilerCode = [
    "/**",
    " * Minimal passthrough compiler skeleton.",
    " * Each non-empty, non-comment line is emitted as a runtime print call.",
    " */",
    "export function compile(source, options = {}) {",
    '  const text = String(source ?? "");',
    "  const lines = text.split(/\\r?\\n/);",
    "  const tokens = [];",
    "  const statements = [];",
    "  const lineMap = {};",
    "  const emitted = [];",
    "",
    "  for (let i = 0; i < lines.length; i++) {",
    "    const raw = lines[i];",
    "    const trimmed = raw.trim();",
    '    if (!trimmed || trimmed.startsWith("//")) continue;',
    "    const lineNo = i + 1;",
    '    tokens.push({ type: "LINE", value: trimmed, line: lineNo });',
    '    statements.push({ type: "Print", value: trimmed, line: lineNo });',
    "    lineMap[emitted.length + 1] = lineNo;",
    "    emitted.push(`runtime.print(${JSON.stringify(trimmed)});`);",
    "  }",
    "",
    "  return {",
    "    ok: true,",
    '    code: emitted.join("\\n"),',
    "    tokens,",
    '    ast: { type: "Program", body: statements },',
    "    lineMap,",
    "    error: null,",
    "  };",
    "}",
    "",
  ].join("\n");

  const runtimeCode = [
    "/**",
    " * Minimal runtime skeleton.",
    " * Receives the sandbox host object and exposes helpers to compiled code.",
    " */",
    "export function createRuntime(host) {",
    "  return {",
    "    print: (...args) => host.print(...args),",
    "  };",
    "}",
    "",
  ].join("\n");

  const tests = [];
  const entryCode = "// Write your program here.\n";

  return {
    manifest,
    compilerCode,
    runtimeCode,
    tests,
    files: {
      [entryFile]: entryCode,
    },
  };
}

/**
 * Convert a language bundle object into a VFS structure.
 */
export function bundleToVfs(bundle) {
  const now = Date.now();
  const safe = isPlainObject(bundle) ? bundle : createEmptySkeleton();
  const manifestRes = validateManifest(safe.manifest);
  const manifest = manifestRes.manifest || createEmptySkeleton().manifest;
  const tests = Array.isArray(safe.tests) ? safe.tests : [];
  const entryFile = manifest.entryFile || `main.${manifest.fileExt || "txt"}`;

  const files = {
    "language.manifest.json": {
      content: JSON.stringify(manifest, null, 2),
      language: "json",
      updatedAt: now,
    },
    "lang/compiler.js": {
      content: String(safe.compilerCode ?? ""),
      language: "javascript",
      updatedAt: now,
    },
    "lang/runtime.js": {
      content: String(safe.runtimeCode ?? ""),
      language: "javascript",
      updatedAt: now,
    },
    "tests.json": {
      content: JSON.stringify(tests, null, 2),
      language: "json",
      updatedAt: now,
    },
  };

  if (isPlainObject(safe.files)) {
    for (const [name, content] of Object.entries(safe.files)) {
      if (!name || name in files) continue;
      files[name] = {
        content: String(content ?? ""),
        language: inferFileLanguage(name),
        updatedAt: now,
      };
    }
  }

  if (!files[entryFile]) {
    files[entryFile] = {
      content: "",
      language: inferFileLanguage(entryFile),
      updatedAt: now,
    };
  }

  return {
    version: 2,
    activeFile: entryFile,
    files,
  };
}

/**
 * Convert a VFS structure back into a language bundle object.
 */
export function vfsToBundle(vfs) {
  const rawFiles = isPlainObject(vfs?.files) ? vfs.files : {};
  const readContent = (name) => {
    const entry = rawFiles[name];
    if (entry === undefined) return undefined;
    return typeof entry === "string" ? entry : String(entry?.content ?? "");
  };

  let manifest = null;
  const manifestText = readContent("language.manifest.json");
  if (typeof manifestText === "string" && manifestText.trim()) {
    try {
      manifest = JSON.parse(manifestText);
    } catch {
      manifest = null;
    }
  }

  const compilerCode = readContent("lang/compiler.js") ?? "";
  const runtimeCode = readContent("lang/runtime.js") ?? "";

  let tests = [];
  const testsText = readContent("tests.json");
  if (typeof testsText === "string" && testsText.trim()) {
    try {
      const parsedTests = JSON.parse(testsText);
      if (Array.isArray(parsedTests)) tests = parsedTests;
    } catch {
      tests = [];
    }
  }

  const extraFiles = {};
  for (const name of Object.keys(rawFiles)) {
    if (REQUIRED_BUNDLE_FILES.includes(name)) continue;
    extraFiles[name] = readContent(name) ?? "";
  }

  return {
    manifest,
    compilerCode,
    runtimeCode,
    tests,
    files: extraFiles,
  };
}

/**
 * Sanitize an SVG element descriptor strictly against SVG_ALLOWED_TAGS / SVG_ALLOWED_ATTRS.
 * Returns null if the element is disallowed or unsafe.
 */
function sanitizeSvgElement(el) {
  if (!isPlainObject(el)) return null;
  const tag = typeof el.tag === "string" ? el.tag.toLowerCase().trim() : "";
  if (!SVG_TAG_SET.has(tag)) return null;

  const attrs = {};
  if (isPlainObject(el.attrs)) {
    for (const [rawKey, rawVal] of Object.entries(el.attrs)) {
      const key = String(rawKey ?? "").toLowerCase().trim();
      if (!key) continue;
      // Reject event handlers, style, href/xlink:href explicitly
      if (key.startsWith("on") || key === "style" || key === "href" || key === "xlink:href") {
        continue;
      }
      if (!SVG_ATTR_SET.has(key)) continue;
      const val = clampString(rawVal, SANITIZE_CAPS.maxAttrLen);
      if (UNSAFE_URI_RE.test(val)) continue;
      if (key === "transform" && !SAFE_TRANSFORM_RE.test(val)) continue;
      attrs[key] = val;
    }
  }

  const out = { tag, attrs };
  if (tag === "text" && el.text !== undefined) {
    out.text = clampString(el.text, SANITIZE_CAPS.maxTextLen);
  }
  return out;
}

/**
 * Strictly sanitize a declarative view descriptor emitted by host.view(desc).
 * Supports: cards, table, track, grid, svg, controls.
 * Returns a sanitized descriptor object or null if invalid.
 */
export function sanitizeViewDescriptor(desc) {
  if (!isPlainObject(desc)) return null;
  const type = typeof desc.type === "string" ? desc.type.trim().toLowerCase() : "";
  if (!VIEW_TYPES.includes(type)) return null;

  const title = desc.title !== undefined ? clampString(desc.title, 200) : "";

  if (type === "cards") {
    const rawItems = Array.isArray(desc.items) ? desc.items : [];
    const items = [];
    for (let i = 0; i < rawItems.length && items.length < SANITIZE_CAPS.maxCards; i++) {
      const it = rawItems[i];
      if (!isPlainObject(it)) continue;
      items.push({
        label: clampString(it.label ?? it.title ?? "", 160),
        value: clampString(it.value ?? "", 300),
        detail: it.detail !== undefined ? clampString(it.detail, 400) : "",
        accent: typeof it.accent === "string" && !UNSAFE_URI_RE.test(it.accent) ? clampString(it.accent, 64) : "",
      });
    }
    return { type: "cards", title, items };
  }

  if (type === "table") {
    const rawCols = Array.isArray(desc.columns) ? desc.columns : [];
    const columns = rawCols.slice(0, SANITIZE_CAPS.maxColumns).map((c) => clampString(c, 120));
    const rawRows = Array.isArray(desc.rows) ? desc.rows : [];
    const rows = [];
    for (let i = 0; i < rawRows.length && rows.length < SANITIZE_CAPS.maxRows; i++) {
      const r = rawRows[i];
      if (Array.isArray(r)) {
        rows.push(r.slice(0, SANITIZE_CAPS.maxColumns).map((cell) => clampString(cell, 300)));
      } else if (isPlainObject(r)) {
        const obj = {};
        const keys = columns.length > 0 ? columns : Object.keys(r).slice(0, SANITIZE_CAPS.maxColumns);
        for (const k of keys) {
          obj[k] = clampString(r[k] ?? "", 300);
        }
        rows.push(obj);
      }
    }
    return { type: "table", title, columns, rows };
  }

  if (type === "track") {
    const rawSteps = Array.isArray(desc.steps) ? desc.steps : [];
    const steps = [];
    for (let i = 0; i < rawSteps.length && steps.length < SANITIZE_CAPS.maxTrackSteps; i++) {
      const st = rawSteps[i];
      if (isPlainObject(st)) {
        steps.push({
          label: clampString(st.label ?? "", 64),
          kind: clampString(st.kind ?? "", 40),
          active: Boolean(st.active),
          value: st.value !== undefined ? clampString(st.value, 64) : "",
        });
      } else {
        steps.push({ label: clampString(st, 64), kind: "", active: false, value: "" });
      }
    }
    const meta = desc.meta !== undefined ? clampString(desc.meta, 120) : "";
    return { type: "track", title, meta, steps };
  }

  if (type === "grid") {
    const rawCells = Array.isArray(desc.cells) ? desc.cells : [];
    const cells = [];
    const colCount = Math.min(SANITIZE_CAPS.maxGridCols, Math.max(1, Math.floor(finiteNumber(desc.cols, 0)) || 0));
    for (let r = 0; r < rawCells.length && r < SANITIZE_CAPS.maxGridRows; r++) {
      const row = rawCells[r];
      if (Array.isArray(row)) {
        const outRow = [];
        for (let c = 0; c < row.length && c < SANITIZE_CAPS.maxGridCols; c++) {
          const cell = row[c];
          if (isPlainObject(cell)) {
            outRow.push({
              label: clampString(cell.label ?? cell.value ?? "", 64),
              color: typeof cell.color === "string" && !UNSAFE_URI_RE.test(cell.color) ? clampString(cell.color, 64) : "",
              highlight: Boolean(cell.highlight),
            });
          } else {
            outRow.push({ label: clampString(cell, 64), color: "", highlight: false });
          }
        }
        cells.push(outRow);
      } else if (isPlainObject(row)) {
        cells.push({
          label: clampString(row.label ?? row.value ?? "", 64),
          color: typeof row.color === "string" && !UNSAFE_URI_RE.test(row.color) ? clampString(row.color, 64) : "",
          highlight: Boolean(row.highlight),
        });
      } else {
        cells.push({ label: clampString(row, 64), color: "", highlight: false });
      }
    }
    const result = { type: "grid", title, cells };
    if (colCount > 0) result.cols = colCount;
    return result;
  }

  if (type === "svg") {
    const width = Math.max(1, Math.min(2000, finiteNumber(desc.width, 400)));
    const height = Math.max(1, Math.min(2000, finiteNumber(desc.height, 240)));
    const viewBox =
      typeof desc.viewBox === "string" && /^[\d\s.,-]+$/.test(desc.viewBox.trim())
        ? desc.viewBox.trim()
        : `0 0 ${width} ${height}`;
    const rawElements = Array.isArray(desc.elements) ? desc.elements : [];
    const elements = [];
    for (let i = 0; i < rawElements.length && elements.length < SANITIZE_CAPS.maxSvgElements; i++) {
      const clean = sanitizeSvgElement(rawElements[i]);
      if (clean) elements.push(clean);
    }
    return { type: "svg", title, width, height, viewBox, elements };
  }

  if (type === "controls") {
    const rawItems = Array.isArray(desc.items)
      ? desc.items
      : Array.isArray(desc.buttons)
        ? desc.buttons
        : [];
    const items = [];
    for (let i = 0; i < rawItems.length && items.length < SANITIZE_CAPS.maxControls; i++) {
      const it = rawItems[i];
      if (!isPlainObject(it)) continue;
      const id = clampString(it.id ?? it.action ?? `action-${i}`, 120).trim();
      const label = clampString(it.label ?? id, 120);
      if (!id) continue;
      items.push({
        id,
        label,
        kind: clampString(it.kind ?? "button", 32),
        disabled: Boolean(it.disabled),
        variant: clampString(it.variant ?? "", 32),
      });
    }
    return { type: "controls", title, items };
  }

  return null;
}
