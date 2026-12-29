/**
 * langbuildX — Workspace Persistence, .lbx Bundle Import/Export & Standalone HTML Exporter (v2)
 * Strictly zero-dependency ES2022 module.
 */

import {
  MANIFEST_SCHEMA_VERSION,
  SVG_ALLOWED_TAGS,
  SVG_ALLOWED_ATTRS,
  stripModuleExports,
  validateBundle,
  validateManifest,
  vfsToBundle,
} from "./lang-host.js";
import { saveFile } from "./platform.js";

export const STORAGE_KEY = "langbuildx_workspace_v2";

function slugifyName(name) {
  const raw = typeof name === "string" ? name : "";
  const slug = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "custom-language";
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeForInlineScript(text) {
  return String(text ?? "").replace(/<\/script/gi, "<\\/script");
}

function getSafeLocalStorage() {
  try {
    if (typeof localStorage === "undefined" || localStorage === null) {
      return null;
    }
    return localStorage;
  } catch {
    return null;
  }
}

function normalizeBundleInput(bundleOrVfs) {
  if (!bundleOrVfs || typeof bundleOrVfs !== "object") return null;
  if (bundleOrVfs.files && bundleOrVfs.files["language.manifest.json"] !== undefined) {
    return vfsToBundle(bundleOrVfs);
  }
  return {
    manifest: bundleOrVfs.manifest,
    compilerCode: bundleOrVfs.compilerCode ?? "",
    runtimeCode: bundleOrVfs.runtimeCode ?? "",
    tests: Array.isArray(bundleOrVfs.tests) ? bundleOrVfs.tests : [],
    files:
      bundleOrVfs.files && typeof bundleOrVfs.files === "object" && !Array.isArray(bundleOrVfs.files)
        ? bundleOrVfs.files
        : {},
  };
}

/**
 * Load persisted v2 workspace state from localStorage.
 * Intentionally ignores legacy v1 storage keys.
 * Returns { bundle, activeFile, code, trusted, savedAt } or null.
 */
export function loadWorkspaceState() {
  const store = getSafeLocalStorage();
  if (!store) return null;

  let raw;
  try {
    raw = store.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "string") return null;

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  let bundle = null;
  if (parsed.bundle && typeof parsed.bundle === "object") {
    const res = validateBundle(parsed.bundle);
    if (res.valid) {
      bundle = parsed.bundle;
    }
  }

  return {
    bundle,
    activeFile: typeof parsed.activeFile === "string" ? parsed.activeFile : null,
    code: typeof parsed.code === "string" ? parsed.code : "",
    trusted: Boolean(parsed.trusted),
    savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : null,
  };
}

/**
 * Immediately persist v2 workspace state to localStorage.
 */
export function saveWorkspaceStateNow(state) {
  const store = getSafeLocalStorage();
  if (!store || !state || typeof state !== "object") {
    return false;
  }

  const payload = {
    version: 2,
    bundle: state.bundle && typeof state.bundle === "object" ? state.bundle : null,
    activeFile: typeof state.activeFile === "string" ? state.activeFile : null,
    code: typeof state.code === "string" ? state.code : "",
    trusted: Boolean(state.trusted),
    savedAt: new Date().toISOString(),
  };

  try {
    store.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * Create a debounced saver controller around saveFn.
 */
export function createDebouncedSaver(saveFn, delayMs = 300) {
  let timerId = null;
  let pendingPayload = null;
  let hasPending = false;

  const cancel = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    pendingPayload = null;
    hasPending = false;
  };

  const flush = () => {
    if (!hasPending) return undefined;
    const payload = pendingPayload;
    cancel();
    return saveFn(payload);
  };

  const schedule = (payload) => {
    pendingPayload = payload;
    hasPending = true;
    if (timerId !== null) {
      clearTimeout(timerId);
    }
    timerId = setTimeout(() => {
      const next = pendingPayload;
      timerId = null;
      pendingPayload = null;
      hasPending = false;
      saveFn(next);
    }, delayMs);
  };

  return { schedule, flush, cancel };
}

/**
 * Export a language bundle (or VFS) as a .lbx JSON envelope via platform saveFile().
 * Returns { saved, path, cancelled, error }.
 */
export async function exportLangpack(bundleOrVfs) {
  const bundle = normalizeBundleInput(bundleOrVfs);
  const validation = validateBundle(bundle);
  if (!validation.valid) {
    return {
      saved: false,
      path: null,
      cancelled: false,
      error: `Invalid language bundle: ${validation.errors.slice(0, 4).join(" ")}`,
    };
  }

  const envelope = {
    format: "langbuildx-bundle",
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    bundle,
  };

  const filename = `${slugifyName(bundle.manifest?.name)}.lbx`;
  const jsonText = JSON.stringify(envelope, null, 2);

  try {
    const result = await saveFile(filename, jsonText, {
      name: "langbuildX Language Bundle",
      extensions: ["lbx", "json"],
    });
    return {
      saved: Boolean(result?.saved),
      path: result?.path ?? null,
      cancelled: Boolean(result?.cancelled),
      error: null,
    };
  } catch (err) {
    return {
      saved: false,
      path: null,
      cancelled: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Parse and validate an imported .lbx bundle JSON string.
 * Imported bundles are ALWAYS marked `untrusted: true` so the UI requires confirmation before execution.
 * Returns { ok, bundle, untrusted: true, error }.
 */
export function parseLangpack(jsonText) {
  if (typeof jsonText !== "string" || !jsonText.trim()) {
    return {
      ok: false,
      bundle: null,
      untrusted: true,
      error: "The imported file is empty. Please choose a valid .lbx language bundle.",
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      ok: false,
      bundle: null,
      untrusted: true,
      error: "Could not parse this file as valid JSON.",
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      bundle: null,
      untrusted: true,
      error: "The imported file must contain a JSON object describing a language bundle.",
    };
  }

  const rawBundle =
    parsed.format === "langbuildx-bundle" && parsed.bundle && typeof parsed.bundle === "object"
      ? parsed.bundle
      : parsed;

  const bundle = normalizeBundleInput(rawBundle);
  const validation = validateBundle(bundle);
  if (!validation.valid) {
    const details = validation.errors.slice(0, 4).join(" ");
    const suffix = validation.errors.length > 4 ? ` (+${validation.errors.length - 4} more)` : "";
    return {
      ok: false,
      bundle: null,
      untrusted: true,
      error: `Invalid language bundle: ${details}${suffix}`,
    };
  }

  const manifestRes = validateManifest(bundle.manifest);
  return {
    ok: true,
    bundle: {
      manifest: manifestRes.manifest,
      compilerCode: bundle.compilerCode,
      runtimeCode: bundle.runtimeCode,
      tests: Array.isArray(bundle.tests) ? bundle.tests : [],
      files: bundle.files || {},
    },
    untrusted: true,
    error: null,
  };
}

/**
 * Build a fully self-contained, offline-capable HTML file for a dynamic language bundle.
 * Includes:
 * - Strict-mode shadowed module factory with line-anchored export stripping
 * - Generic host.print / host.log console
 * - Generic host.canvas (clear, rect, circle, line, poly, text, setStyle)
 * - Generic onTick interactive 60fps canvas loop (keyboard, pointer, MAX_STEPS, Stop/Restart)
 * - Generic host.audio (WebAudio tone, noise, sequence)
 * - Strictly sanitized host.view() renderer (cards, table, track, grid, svg, controls + onAction)
 * - Zero external URLs or CDNs, inline SVG favicon, safe </script escaping
 */
export function buildStandaloneHTML({
  manifest,
  compilerCode = "",
  runtimeCode = "",
  entryCode = "",
  files = {},
  title,
} = {}) {
  const safeManifestRes = validateManifest(
    manifest && typeof manifest === "object"
      ? manifest
      : {
          schemaVersion: MANIFEST_SCHEMA_VERSION,
          name: title || "langbuildX App",
          fileExt: "txt",
          entryFile: "main.txt",
        }
  );
  const safeManifest = safeManifestRes.manifest;
  const pageTitle = String(title || safeManifest.name || "langbuildX App");
  const entryFile = safeManifest.entryFile || `main.${safeManifest.fileExt || "txt"}`;
  const initialCode = String(
    entryCode !== undefined && entryCode !== ""
      ? entryCode
      : (files && typeof files === "object" && typeof files[entryFile] === "string" ? files[entryFile] : "")
  );

  const strippedCompiler = stripModuleExports(String(compilerCode ?? ""));
  const strippedRuntime = stripModuleExports(String(runtimeCode ?? ""));

  const payloadJson = escapeForInlineScript(
    JSON.stringify({
      manifest: safeManifest,
      compilerCode: strippedCompiler,
      runtimeCode: strippedRuntime,
      entryCode: initialCode,
      files: files && typeof files === "object" ? files : {},
      svgAllowedTags: SVG_ALLOWED_TAGS,
      svgAllowedAttrs: SVG_ALLOWED_ATTRS,
    })
  );

  const faviconSvg =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
        '<rect width="32" height="32" rx="7" fill="#0f1115"/>' +
        '<path d="M9 10l6 6-6 6M17 22h6" stroke="#6ea8fe" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' +
      "</svg>"
    );

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(pageTitle)}</title>
  <link rel="icon" type="image/svg+xml" href="${faviconSvg}" />
  <style>
    :root {
      --bg: #0f1115;
      --surface: #171a21;
      --surface-alt: #1f242e;
      --border: #2a3140;
      --text: #edf2f7;
      --muted: #94a3b8;
      --accent: #6ea8fe;
      --green: #4ade80;
      --amber: #fbbf24;
      --red: #f87171;
      --font-sans: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      display: flex;
      flex-direction: column;
    }
    header {
      padding: 12px 18px;
      border-bottom: 1px solid var(--border);
      background: var(--surface);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand h1 { margin: 0; font-size: 1rem; font-weight: 700; }
    .domain-badge {
      font-size: 0.72rem;
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(110, 168, 254, 0.14);
      color: var(--accent);
      border: 1px solid rgba(110, 168, 254, 0.3);
    }
    .toolbar { display: flex; gap: 8px; flex-wrap: wrap; }
    button {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface-alt);
      color: var(--text);
      font: 600 0.8rem/1 var(--font-sans);
      padding: 8px 13px;
      border-radius: 7px;
      cursor: pointer;
    }
    button:hover:not(:disabled) { border-color: var(--accent); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    button.primary { background: var(--accent); color: #0f1115; border-color: transparent; }
    button.danger { color: var(--red); border-color: rgba(248, 113, 113, 0.4); }
    main {
      flex: 1;
      display: grid;
      grid-template-columns: minmax(280px, 1fr) minmax(300px, 1.15fr);
      gap: 14px;
      padding: 14px;
      min-height: 0;
    }
    @media (max-width: 820px) {
      main { grid-template-columns: 1fr; }
    }
    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      min-height: 220px;
    }
    .panel-head {
      padding: 8px 12px;
      border-bottom: 1px solid var(--border);
      font-size: 0.78rem;
      font-weight: 700;
      color: var(--muted);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    textarea#source {
      flex: 1;
      width: 100%;
      min-height: 280px;
      border: 0;
      outline: none;
      resize: vertical;
      padding: 12px;
      background: var(--bg);
      color: var(--text);
      font: 13px/1.55 var(--font-mono);
    }
    .output-stack {
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      overflow: auto;
      flex: 1;
    }
    .console {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px;
      font: 12.5px/1.5 var(--font-mono);
      min-height: 72px;
      max-height: 220px;
      overflow: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .log-line.error { color: var(--red); }
    .log-line.info { color: var(--muted); }
    .canvas-card {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .canvas-card[hidden] { display: none !important; }
    canvas#stage {
      width: 100%;
      max-width: 640px;
      height: auto;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: #0b0d12;
      display: block;
    }
    .canvas-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 0.75rem; color: var(--muted); }
    .views-root { display: flex; flex-direction: column; gap: 10px; }
    .view-card {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 12px;
    }
    .view-title { margin: 0 0 8px; font-size: 0.82rem; font-weight: 700; color: var(--muted); }
    .cards-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; }
    .card-item { background: var(--surface-alt); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; }
    .card-label { font-size: 0.72rem; color: var(--muted); }
    .card-value { font-size: 1rem; font-weight: 700; color: var(--accent); margin-top: 2px; word-break: break-word; }
    .card-detail { font-size: 0.74rem; color: var(--text); margin-top: 4px; opacity: 0.85; }
    .view-table-wrap { overflow-x: auto; }
    table.view-table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
    table.view-table th, table.view-table td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); }
    table.view-table th { color: var(--accent); font-weight: 600; }
    .track-row { display: flex; flex-wrap: wrap; gap: 6px; }
    .track-step { min-width: 56px; padding: 6px 8px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface-alt); text-align: center; font-size: 0.75rem; }
    .track-step.active { border-color: var(--accent); background: rgba(110, 168, 254, 0.22); }
    .view-grid { display: grid; gap: 6px; }
    .grid-cell { padding: 8px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface-alt); text-align: center; font-size: 0.8rem; }
    .grid-cell.highlight { border-color: var(--green); }
    .controls-row { display: flex; flex-wrap: wrap; gap: 8px; }
    svg.view-svg { width: 100%; max-width: 640px; height: auto; display: block; border: 1px solid var(--border); border-radius: 6px; background: #0b0d12; }
    .status-line { font-size: 0.74rem; color: var(--muted); }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <h1>${escapeHtml(pageTitle)}</h1>
      <span class="domain-badge">${escapeHtml(safeManifest.domain || "general")}</span>
    </div>
    <div class="toolbar">
      <button id="btn-run" class="primary" type="button">Run</button>
      <button id="btn-stop" class="danger" type="button" disabled>Stop</button>
      <button id="btn-restart" type="button">Restart</button>
      <button id="btn-clear" type="button">Clear Output</button>
    </div>
  </header>
  <main>
    <section class="panel">
      <div class="panel-head">
        <span>${escapeHtml(entryFile)}</span>
        <span id="status" class="status-line">Ready</span>
      </div>
      <textarea id="source" spellcheck="false" aria-label="Program source"></textarea>
    </section>
    <section class="panel">
      <div class="panel-head">
        <span>Output</span>
        <span id="tick-badge" class="status-line"></span>
      </div>
      <div class="output-stack">
        <div id="console" class="console" role="log" aria-live="polite"></div>
        <div id="canvas-card" class="canvas-card" hidden>
          <div class="canvas-bar">
            <span>Canvas</span>
            <span id="canvas-info"></span>
          </div>
          <canvas id="stage" width="480" height="320" tabindex="0"></canvas>
        </div>
        <div id="views-root" class="views-root"></div>
      </div>
    </section>
  </main>

  <script>
  (() => {
    "use strict";
    const BUNDLE = ${payloadJson};
    const SVG_TAGS = new Set(BUNDLE.svgAllowedTags || ["rect", "circle", "line", "path", "text", "polygon"]);
    const SVG_ATTRS = new Set(BUNDLE.svgAllowedAttrs || []);
    const UNSAFE_URI_RE = /(?:^|\\s)(?:javascript|vbscript)\\s*:|data\\s*:\\s*text\\/html/i;
    const SAFE_TRANSFORM_RE = /^[a-zA-Z0-9\\s,.\\-+()]*$/;
    const MAX_TICKS_STEPS = 50000;
    const MAX_ELEMENTS = 500;
    const MAX_ROWS = 500;
    const MAX_COLS = 50;

    const sourceEl = document.getElementById("source");
    const consoleEl = document.getElementById("console");
    const viewsEl = document.getElementById("views-root");
    const canvasCard = document.getElementById("canvas-card");
    const canvasEl = document.getElementById("stage");
    const canvasInfo = document.getElementById("canvas-info");
    const statusEl = document.getElementById("status");
    const tickBadge = document.getElementById("tick-badge");
    const btnRun = document.getElementById("btn-run");
    const btnStop = document.getElementById("btn-stop");
    const btnRestart = document.getElementById("btn-restart");
    const btnClear = document.getElementById("btn-clear");

    sourceEl.value = BUNDLE.entryCode || "";

    let rafId = null;
    let running = false;
    let tickCount = 0;
    let lastTime = 0;
    let activeTickFn = null;
    let activeActionFn = null;
    let audioCtx = null;

    const inputState = {
      keysDown: new Set(),
      keysPressed: new Set(),
      pointer: { x: 0, y: 0, down: false },
    };

    function clearNode(node) {
      while (node.firstChild) node.removeChild(node.firstChild);
    }

    function appendLog(text, kind) {
      const line = document.createElement("div");
      line.className = "log-line" + (kind ? " " + kind : "");
      line.textContent = String(text ?? "");
      consoleEl.appendChild(line);
      consoleEl.scrollTop = consoleEl.scrollHeight;
    }

    function clampStr(v, max) {
      const s = String(v ?? "");
      return s.length > max ? s.slice(0, max) : s;
    }

    function sanitizeView(desc) {
      if (!desc || typeof desc !== "object" || Array.isArray(desc)) return null;
      const type = String(desc.type || "").toLowerCase().trim();
      const title = desc.title !== undefined ? clampStr(desc.title, 200) : "";

      if (type === "cards") {
        const raw = Array.isArray(desc.items) ? desc.items : [];
        const items = [];
        for (let i = 0; i < raw.length && items.length < 100; i++) {
          const it = raw[i];
          if (!it || typeof it !== "object") continue;
          items.push({
            label: clampStr(it.label ?? it.title ?? "", 160),
            value: clampStr(it.value ?? "", 300),
            detail: it.detail !== undefined ? clampStr(it.detail, 400) : "",
          });
        }
        return { type, title, items };
      }
      if (type === "table") {
        const cols = Array.isArray(desc.columns) ? desc.columns.slice(0, MAX_COLS).map((c) => clampStr(c, 120)) : [];
        const rawRows = Array.isArray(desc.rows) ? desc.rows : [];
        const rows = [];
        for (let i = 0; i < rawRows.length && rows.length < MAX_ROWS; i++) {
          const r = rawRows[i];
          if (Array.isArray(r)) {
            rows.push(r.slice(0, MAX_COLS).map((c) => clampStr(c, 300)));
          } else if (r && typeof r === "object") {
            const obj = {};
            const keys = cols.length ? cols : Object.keys(r).slice(0, MAX_COLS);
            for (const k of keys) obj[k] = clampStr(r[k] ?? "", 300);
            rows.push(obj);
          }
        }
        return { type, title, columns: cols, rows };
      }
      if (type === "track") {
        const raw = Array.isArray(desc.steps) ? desc.steps : [];
        const steps = raw.slice(0, 256).map((st) =>
          st && typeof st === "object"
            ? { label: clampStr(st.label ?? "", 64), kind: clampStr(st.kind ?? "", 40), active: Boolean(st.active), value: clampStr(st.value ?? "", 64) }
            : { label: clampStr(st, 64), kind: "", active: false, value: "" }
        );
        return { type, title, steps };
      }
      if (type === "grid") {
        const raw = Array.isArray(desc.cells) ? desc.cells : [];
        const cells = raw.slice(0, 64).map((row) =>
          Array.isArray(row)
            ? row.slice(0, 64).map((c) => (c && typeof c === "object" ? { label: clampStr(c.label ?? c.value ?? "", 64), highlight: Boolean(c.highlight) } : { label: clampStr(c, 64), highlight: false }))
            : (row && typeof row === "object" ? { label: clampStr(row.label ?? row.value ?? "", 64), highlight: Boolean(row.highlight) } : { label: clampStr(row, 64), highlight: false })
        );
        return { type, title, cols: Number.isFinite(Number(desc.cols)) ? Math.max(1, Math.min(64, Math.floor(Number(desc.cols)))) : 0, cells };
      }
      if (type === "svg") {
        const width = Math.max(1, Math.min(2000, Number.isFinite(Number(desc.width)) ? Number(desc.width) : 400));
        const height = Math.max(1, Math.min(2000, Number.isFinite(Number(desc.height)) ? Number(desc.height) : 240));
        const viewBox = typeof desc.viewBox === "string" && /^[\\d\\s.,-]+$/.test(desc.viewBox.trim()) ? desc.viewBox.trim() : "0 0 " + width + " " + height;
        const rawEls = Array.isArray(desc.elements) ? desc.elements : [];
        const elements = [];
        for (let i = 0; i < rawEls.length && elements.length < MAX_ELEMENTS; i++) {
          const el = rawEls[i];
          if (!el || typeof el !== "object") continue;
          const tag = String(el.tag || "").toLowerCase().trim();
          if (!SVG_TAGS.has(tag)) continue;
          const attrs = {};
          if (el.attrs && typeof el.attrs === "object") {
            for (const [rk, rv] of Object.entries(el.attrs)) {
              const k = String(rk || "").toLowerCase().trim();
              if (!k || k.startsWith("on") || k === "style" || k === "href" || k === "xlink:href") continue;
              if (!SVG_ATTRS.has(k)) continue;
              const v = clampStr(rv, 1024);
              if (UNSAFE_URI_RE.test(v)) continue;
              if (k === "transform" && !SAFE_TRANSFORM_RE.test(v)) continue;
              attrs[k] = v;
            }
          }
          const clean = { tag, attrs };
          if (tag === "text" && el.text !== undefined) clean.text = clampStr(el.text, 500);
          elements.push(clean);
        }
        return { type, title, width, height, viewBox, elements };
      }
      if (type === "controls") {
        const raw = Array.isArray(desc.items) ? desc.items : Array.isArray(desc.buttons) ? desc.buttons : [];
        const items = [];
        for (let i = 0; i < raw.length && items.length < 40; i++) {
          const it = raw[i];
          if (!it || typeof it !== "object") continue;
          const id = clampStr(it.id ?? it.action ?? "action-" + i, 120).trim();
          if (!id) continue;
          items.push({ id, label: clampStr(it.label ?? id, 120), disabled: Boolean(it.disabled) });
        }
        return { type, title, items };
      }
      return null;
    }

    function renderView(rawDesc) {
      const desc = sanitizeView(rawDesc);
      if (!desc) return;

      const card = document.createElement("div");
      card.className = "view-card";
      if (desc.title) {
        const h = document.createElement("h3");
        h.className = "view-title";
        h.textContent = desc.title;
        card.appendChild(h);
      }

      if (desc.type === "cards") {
        const grid = document.createElement("div");
        grid.className = "cards-grid";
        for (const it of desc.items) {
          const box = document.createElement("div");
          box.className = "card-item";
          const lbl = document.createElement("div");
          lbl.className = "card-label";
          lbl.textContent = it.label;
          const val = document.createElement("div");
          val.className = "card-value";
          val.textContent = it.value;
          box.appendChild(lbl);
          box.appendChild(val);
          if (it.detail) {
            const det = document.createElement("div");
            det.className = "card-detail";
            det.textContent = it.detail;
            box.appendChild(det);
          }
          grid.appendChild(box);
        }
        card.appendChild(grid);
      } else if (desc.type === "table") {
        const wrap = document.createElement("div");
        wrap.className = "view-table-wrap";
        const tbl = document.createElement("table");
        tbl.className = "view-table";
        const cols = desc.columns.length ? desc.columns : (desc.rows[0] && !Array.isArray(desc.rows[0]) ? Object.keys(desc.rows[0]) : []);
        if (cols.length) {
          const thead = document.createElement("thead");
          const htr = document.createElement("tr");
          for (const c of cols) {
            const th = document.createElement("th");
            th.textContent = c;
            htr.appendChild(th);
          }
          thead.appendChild(htr);
          tbl.appendChild(thead);
        }
        const tbody = document.createElement("tbody");
        for (const row of desc.rows) {
          const tr = document.createElement("tr");
          if (Array.isArray(row)) {
            for (const cell of row) {
              const td = document.createElement("td");
              td.textContent = cell;
              tr.appendChild(td);
            }
          } else {
            for (const c of cols) {
              const td = document.createElement("td");
              td.textContent = row[c] ?? "";
              tr.appendChild(td);
            }
          }
          tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        wrap.appendChild(tbl);
        card.appendChild(wrap);
      } else if (desc.type === "track") {
        const row = document.createElement("div");
        row.className = "track-row";
        for (const st of desc.steps) {
          const el = document.createElement("div");
          el.className = "track-step" + (st.active ? " active" : "");
          el.textContent = st.label || st.value || st.kind || "—";
          row.appendChild(el);
        }
        card.appendChild(row);
      } else if (desc.type === "grid") {
        const is2d = desc.cells.length > 0 && Array.isArray(desc.cells[0]);
        const grid = document.createElement("div");
        grid.className = "view-grid";
        const cols = desc.cols || (is2d ? desc.cells[0].length : Math.min(4, Math.max(1, desc.cells.length)));
        grid.style.gridTemplateColumns = "repeat(" + cols + ", minmax(0, 1fr))";
        const flat = is2d ? desc.cells.flat() : desc.cells;
        for (const cell of flat) {
          const el = document.createElement("div");
          el.className = "grid-cell" + (cell.highlight ? " highlight" : "");
          el.textContent = cell.label;
          grid.appendChild(el);
        }
        card.appendChild(grid);
      } else if (desc.type === "svg") {
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("class", "view-svg");
        svg.setAttribute("width", String(desc.width));
        svg.setAttribute("height", String(desc.height));
        svg.setAttribute("viewBox", desc.viewBox);
        for (const el of desc.elements) {
          const node = document.createElementNS(ns, el.tag);
          for (const [k, v] of Object.entries(el.attrs)) {
            node.setAttribute(k, v);
          }
          if (el.tag === "text" && el.text !== undefined) {
            node.textContent = el.text;
          }
          svg.appendChild(node);
        }
        card.appendChild(svg);
      } else if (desc.type === "controls") {
        const row = document.createElement("div");
        row.className = "controls-row";
        for (const it of desc.items) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = it.label;
          btn.disabled = it.disabled;
          btn.addEventListener("click", () => {
            if (typeof activeActionFn === "function") {
              try {
                activeActionFn(it.id);
              } catch (err) {
                appendLog("Action error: " + (err && err.message ? err.message : String(err)), "error");
              }
            }
          });
          row.appendChild(btn);
        }
        card.appendChild(row);
      }

      viewsEl.appendChild(card);
    }

    function createCanvasApi() {
      const ctx = canvasEl.getContext("2d");
      let strokeStyle = "#6ea8fe";
      let fillStyle = "#6ea8fe";
      let lineWidth = 2;
      let font = "14px ui-sans-serif, system-ui, sans-serif";
      const show = () => { canvasCard.hidden = false; };
      return {
        width: canvasEl.width,
        height: canvasEl.height,
        clear(color) {
          show();
          if (!ctx) return;
          if (color) {
            ctx.fillStyle = String(color);
            ctx.fillRect(0, 0, canvasEl.width, canvasEl.height);
          } else {
            ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
          }
        },
        setStyle(opts) {
          if (!opts || typeof opts !== "object") return;
          if (opts.fill) fillStyle = String(opts.fill);
          if (opts.stroke) strokeStyle = String(opts.stroke);
          if (Number.isFinite(Number(opts.lineWidth))) lineWidth = Number(opts.lineWidth);
          if (opts.font) font = String(opts.font);
        },
        rect(x, y, w, h, color) {
          show();
          if (!ctx) return;
          ctx.fillStyle = color ? String(color) : fillStyle;
          ctx.fillRect(Number(x) || 0, Number(y) || 0, Number(w) || 0, Number(h) || 0);
        },
        circle(x, y, r, color) {
          show();
          if (!ctx) return;
          ctx.beginPath();
          ctx.arc(Number(x) || 0, Number(y) || 0, Math.max(0, Number(r) || 0), 0, Math.PI * 2);
          ctx.fillStyle = color ? String(color) : fillStyle;
          ctx.fill();
        },
        line(x1, y1, x2, y2, color, width) {
          show();
          if (!ctx) return;
          ctx.beginPath();
          ctx.moveTo(Number(x1) || 0, Number(y1) || 0);
          ctx.lineTo(Number(x2) || 0, Number(y2) || 0);
          ctx.strokeStyle = color ? String(color) : strokeStyle;
          ctx.lineWidth = Number.isFinite(Number(width)) ? Number(width) : lineWidth;
          ctx.stroke();
        },
        poly(points, color) {
          show();
          if (!ctx || !Array.isArray(points) || points.length < 2) return;
          ctx.beginPath();
          for (let i = 0; i < points.length; i++) {
            const p = points[i];
            const px = Array.isArray(p) ? Number(p[0]) || 0 : Number(p && p.x) || 0;
            const py = Array.isArray(p) ? Number(p[1]) || 0 : Number(p && p.y) || 0;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = color ? String(color) : fillStyle;
          ctx.fill();
        },
        text(str, x, y, color, size) {
          show();
          if (!ctx) return;
          ctx.font = Number.isFinite(Number(size)) ? Number(size) + "px ui-sans-serif, system-ui, sans-serif" : font;
          ctx.fillStyle = color ? String(color) : fillStyle;
          ctx.fillText(String(str ?? ""), Number(x) || 0, Number(y) || 0);
        },
      };
    }

    function ensureAudio() {
      if (audioCtx) return audioCtx;
      try {
        const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (Ctor) audioCtx = new Ctor();
      } catch {}
      return audioCtx;
    }

    function createAudioApi() {
      return {
        tone(freq, dur, wave, gainVal) {
          const ctx = ensureAudio();
          if (!ctx) return;
          try {
            const now = ctx.currentTime;
            const f = Math.max(20, Math.min(20000, Number(freq) || 440));
            const d = Math.max(0.02, Math.min(5, Number(dur) || 0.2));
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = ["sine", "square", "sawtooth", "triangle"].includes(wave) ? wave : "triangle";
            osc.frequency.setValueAtTime(f, now);
            g.gain.setValueAtTime(0.001, now);
            g.gain.exponentialRampToValueAtTime(Math.max(0.01, Math.min(0.4, Number(gainVal) || 0.15)), now + 0.01);
            g.gain.exponentialRampToValueAtTime(0.001, now + d);
            osc.connect(g);
            g.connect(ctx.destination);
            osc.start(now);
            osc.stop(now + d + 0.02);
          } catch {}
        },
        noise(dur, gainVal) {
          const ctx = ensureAudio();
          if (!ctx) return;
          try {
            const d = Math.max(0.02, Math.min(2, Number(dur) || 0.1));
            const len = Math.floor(ctx.sampleRate * d);
            const buf = ctx.createBuffer(1, len, ctx.sampleRate);
            const data = buf.getChannelData(0);
            for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
            const src = ctx.createBufferSource();
            src.buffer = buf;
            const g = ctx.createGain();
            g.gain.setValueAtTime(Math.max(0.01, Math.min(0.3, Number(gainVal) || 0.1)), ctx.currentTime);
            src.connect(g);
            g.connect(ctx.destination);
            src.start();
          } catch {}
        },
        sequence(events) {
          if (!Array.isArray(events)) return;
          let delayMs = 0;
          for (const ev of events.slice(0, 128)) {
            if (!ev || typeof ev !== "object") continue;
            const d = delayMs;
            setTimeout(() => {
              if (ev.type === "noise") this.noise(ev.duration ?? 0.08, ev.gain);
              else this.tone(ev.freq ?? ev.pitch ?? 440, ev.duration ?? 0.2, ev.wave, ev.gain);
            }, d);
            delayMs += Math.max(20, Number(ev.stepMs ?? (Number(ev.duration) || 0.2) * 1000));
          }
        },
      };
    }

    function stopLoop() {
      running = false;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      btnStop.disabled = true;
      statusEl.textContent = tickCount > 0 ? "Stopped" : "Ready";
    }

    function startTickLoop(onTickFn) {
      activeTickFn = onTickFn;
      running = true;
      tickCount = 0;
      lastTime = performance.now();
      btnStop.disabled = false;
      canvasCard.hidden = false;
      statusEl.textContent = "Running (60fps)";

      function frame(now) {
        if (!running) return;
        const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
        lastTime = now;
        tickCount += 1;
        let steps = 0;
        const guard = () => {
          steps += 1;
          if (steps > MAX_TICKS_STEPS) throw new Error("Per-tick step limit exceeded.");
        };
        try {
          activeTickFn({
            dt,
            tick: tickCount,
            keysDown: Array.from(inputState.keysDown),
            keysPressed: Array.from(inputState.keysPressed),
            pointer: { x: inputState.pointer.x, y: inputState.pointer.y, down: inputState.pointer.down },
            guard,
          });
          inputState.keysPressed.clear();
          tickBadge.textContent = "tick " + tickCount;
          canvasInfo.textContent = "x:" + Math.round(inputState.pointer.x) + " y:" + Math.round(inputState.pointer.y);
          rafId = requestAnimationFrame(frame);
        } catch (err) {
          appendLog("Tick error: " + (err && err.message ? err.message : String(err)), "error");
          stopLoop();
        }
      }
      rafId = requestAnimationFrame(frame);
    }

    function compileShadowed(code, returnExpr) {
      const shadowed = ["window", "document", "fetch", "self", "globalThis", "postMessage", "__TAURI_INTERNALS__"];
      const factory = new Function(
        ...shadowed,
        '"use strict";\\n' + code + "\\nreturn (" + returnExpr + ");"
      );
      return factory(undefined, undefined, undefined, undefined, undefined, undefined, undefined);
    }

    function runProgram() {
      stopLoop();
      clearNode(consoleEl);
      clearNode(viewsEl);
      canvasCard.hidden = true;
      tickBadge.textContent = "";
      activeTickFn = null;
      activeActionFn = null;
      inputState.keysPressed.clear();

      const host = {
        print: (...args) => appendLog(args.map((a) => typeof a === "object" ? JSON.stringify(a) : String(a)).join(" ")),
        log: (...args) => appendLog(args.map((a) => typeof a === "object" ? JSON.stringify(a) : String(a)).join(" "), "info"),
        canvas: createCanvasApi(),
        audio: createAudioApi(),
        view: (desc) => renderView(desc),
        onTick: (fn) => { if (typeof fn === "function") activeTickFn = fn; },
        onAction: (fn) => { if (typeof fn === "function") activeActionFn = fn; },
      };

      try {
        const compileFn = compileShadowed(BUNDLE.compilerCode, 'typeof compile === "function" ? compile : null');
        if (typeof compileFn !== "function") {
          throw new Error("lang/compiler.js must export a compile(source, options) function.");
        }
        const createRuntimeFn = compileShadowed(BUNDLE.runtimeCode, 'typeof createRuntime === "function" ? createRuntime : null');
        if (typeof createRuntimeFn !== "function") {
          throw new Error("lang/runtime.js must export a createRuntime(host) function.");
        }

        const compiled = compileFn(sourceEl.value, { manifest: BUNDLE.manifest, files: BUNDLE.files });
        if (!compiled || compiled.ok === false) {
          appendLog(compiled && compiled.error ? String(compiled.error.message || compiled.error) : "Compilation failed.", "error");
          statusEl.textContent = "Error";
          return;
        }

        const runtime = createRuntimeFn(host);
        if (runtime && typeof runtime.onAction === "function" && !activeActionFn) {
          activeActionFn = (id) => runtime.onAction(id);
        }
        if (runtime && typeof runtime.onTick === "function" && !activeTickFn) {
          activeTickFn = (evt) => runtime.onTick(evt);
        }

        let execSteps = 0;
        const __step = () => {
          execSteps += 1;
          if (execSteps > MAX_TICKS_STEPS * 4) throw new Error("Execution step limit exceeded.");
        };
        const __print = (...args) => host.print(...args);

        const execFn = new Function(
          "runtime",
          "rt",
          "host",
          "__print",
          "__step",
          "window",
          "document",
          "fetch",
          "self",
          "globalThis",
          "postMessage",
          "__TAURI_INTERNALS__",
          '"use strict";\\n' + String(compiled.code || "")
        );
        execFn(runtime, runtime, host, __print, __step, undefined, undefined, undefined, undefined, undefined, undefined, undefined);

        if (typeof activeTickFn === "function") {
          startTickLoop(activeTickFn);
        } else {
          statusEl.textContent = "Finished";
        }
      } catch (err) {
        appendLog(err && err.message ? err.message : String(err), "error");
        statusEl.textContent = "Error";
      }
    }

    canvasEl.addEventListener("pointermove", (e) => {
      const rect = canvasEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      inputState.pointer.x = ((e.clientX - rect.left) / rect.width) * canvasEl.width;
      inputState.pointer.y = ((e.clientY - rect.top) / rect.height) * canvasEl.height;
    });
    canvasEl.addEventListener("pointerdown", (e) => {
      inputState.pointer.down = true;
      canvasEl.focus();
      const rect = canvasEl.getBoundingClientRect();
      if (rect.width && rect.height) {
        inputState.pointer.x = ((e.clientX - rect.left) / rect.width) * canvasEl.width;
        inputState.pointer.y = ((e.clientY - rect.top) / rect.height) * canvasEl.height;
      }
    });
    globalThis.addEventListener("pointerup", () => { inputState.pointer.down = false; });
    globalThis.addEventListener("keydown", (e) => {
      if (document.activeElement === sourceEl) return;
      if (!inputState.keysDown.has(e.key)) inputState.keysPressed.add(e.key);
      inputState.keysDown.add(e.key);
    });
    globalThis.addEventListener("keyup", (e) => { inputState.keysDown.delete(e.key); });

    btnRun.addEventListener("click", runProgram);
    btnStop.addEventListener("click", stopLoop);
    btnRestart.addEventListener("click", runProgram);
    btnClear.addEventListener("click", () => {
      clearNode(consoleEl);
      clearNode(viewsEl);
    });

    runProgram();
  })();
  </script>
</body>
</html>`;
}

/**
 * Build and save a standalone offline HTML app via platform saveFile().
 * Returns { saved, path, cancelled, error }.
 */
export async function exportStandaloneHTML(payload) {
  const html = buildStandaloneHTML(payload);
  const name = payload?.title || payload?.manifest?.name || "langbuildx-app";
  const filename = `${slugifyName(name)}.html`;

  try {
    const result = await saveFile(filename, html, {
      name: "Standalone HTML App",
      extensions: ["html"],
    });
    return {
      saved: Boolean(result?.saved),
      path: result?.path ?? null,
      cancelled: Boolean(result?.cancelled),
      error: null,
    };
  } catch (err) {
    return {
      saved: false,
      path: null,
      cancelled: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
