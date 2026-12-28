/**
 * langbuildX — Workspace Persistence, Langpack Import/Export & Standalone HTML Exporter
 * Strictly zero-dependency ES2022 module.
 */

import { validateIR, cloneIR, IR_VERSION } from "./ir-schema.js";
import { saveFile } from "./platform.js";

export const STORAGE_KEY = "langbuildx_studio_state_v1";

/**
 * Converts an arbitrary language name into a safe filename slug.
 */
function slugifyName(name) {
  const raw = typeof name === "string" ? name : "";
  const slug = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "custom-language";
}

/**
 * Escapes HTML special characters for safe interpolation into HTML text/attributes.
 */
function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Safely escapes script-closing sequences for inline <script> embedding.
 */
function escapeForInlineScript(text) {
  return String(text ?? "").replace(/<\/script/gi, "<\\/script");
}

/**
 * Safely accesses globalThis.localStorage (handles SSR, sandboxed iframes, disabled storage).
 */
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

/**
 * Loads and validates saved studio state from localStorage.
 * Returns { presetId, activeIR, code, savedAt } or null if missing/corrupt/invalid.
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

  const validation = validateIR(parsed.activeIR);
  if (!validation.valid) {
    return null;
  }

  return {
    presetId: typeof parsed.presetId === "string" ? parsed.presetId : null,
    activeIR: parsed.activeIR,
    code: typeof parsed.code === "string" ? parsed.code : "",
    savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : null,
  };
}

/**
 * Immediately saves studio workspace state to localStorage.
 * Returns true on success, false on failure.
 */
export function saveWorkspaceStateNow(state) {
  const store = getSafeLocalStorage();
  if (!store || !state || typeof state !== "object") {
    return false;
  }

  const payload = {
    presetId: typeof state.presetId === "string" ? state.presetId : null,
    activeIR: state.activeIR,
    code: typeof state.code === "string" ? state.code : "",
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
 * Creates a debounced saver controller around saveFn.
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
 * Returns rules in an IR that use direct JS macro expansion (expandMode: "js").
 */
export function hasJsMacros(ir) {
  if (!ir || !Array.isArray(ir.rules)) return [];
  return ir.rules.filter((rule) => rule && rule.action === "MACRO" && rule.expandMode === "js");
}

/**
 * Builds a langpack JSON envelope and saves it via platform saveFile().
 * Returns { saved, path, cancelled, error }.
 */
export async function exportLangpack(ir, sampleCode) {
  const clonedIR = cloneIR(ir);
  const envelope = {
    format: "langbuildx-langpack",
    version: IR_VERSION,
    exportedAt: new Date().toISOString(),
    ir: clonedIR,
    sampleCode: String(sampleCode ?? ""),
    tests: Array.isArray(ir?.tests) ? cloneIR(ir.tests) : [],
  };

  const filename = `${slugifyName(clonedIR?.meta?.name)}.langpack.json`;
  const jsonText = JSON.stringify(envelope, null, 2);
  try {
    const result = await saveFile(filename, jsonText, {
      name: "langbuildX Language Pack",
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
 * Parses and validates either a langbuildx-langpack envelope or a raw IR JSON object.
 * Returns { ok: true, ir, sampleCode, error: null }
 *      or { ok: false, ir: null, sampleCode: "", error: "<plain-English error>" }.
 */
export function parseLangpack(jsonText) {
  if (typeof jsonText !== "string" || !jsonText.trim()) {
    return {
      ok: false,
      ir: null,
      sampleCode: "",
      error: "The imported file is empty. Please choose a valid .langpack.json or IR JSON file.",
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      ok: false,
      ir: null,
      sampleCode: "",
      error: "Could not read this file as valid JSON. Check for syntax mistakes or pick another file.",
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      ir: null,
      sampleCode: "",
      error: "The JSON file must contain an object describing a language pack or IR definition.",
    };
  }

  let candidateIR;
  let sampleCode = "";

  if (parsed.format === "langbuildx-langpack") {
    if (!parsed.ir || typeof parsed.ir !== "object" || Array.isArray(parsed.ir)) {
      return {
        ok: false,
        ir: null,
        sampleCode: "",
        error: "This langpack is missing its 'ir' language definition.",
      };
    }
    candidateIR = cloneIR(parsed.ir);
    if (candidateIR.tests === undefined && Array.isArray(parsed.tests)) {
      candidateIR.tests = cloneIR(parsed.tests);
    }
    if (typeof parsed.sampleCode === "string") {
      sampleCode = parsed.sampleCode;
    } else if (typeof candidateIR.starterCode === "string") {
      sampleCode = candidateIR.starterCode;
    }
  } else {
    candidateIR = cloneIR(parsed);
    if (typeof candidateIR.starterCode === "string") {
      sampleCode = candidateIR.starterCode;
    }
  }

  const validation = validateIR(candidateIR);
  if (!validation.valid) {
    const details = validation.errors.slice(0, 4).join(" ");
    const suffix = validation.errors.length > 4 ? ` (+${validation.errors.length - 4} more)` : "";
    return {
      ok: false,
      ir: null,
      sampleCode: "",
      error: `Invalid language definition: ${details}${suffix}`,
    };
  }

  return {
    ok: true,
    ir: candidateIR,
    sampleCode,
    error: null,
  };
}

/**
 * Builds a complete, self-contained, zero-CDN offline HTML5 runner for a compiled program.
 */
export function buildStandaloneHTML({ ir, code, compiledJs }) {
  const langName = typeof ir?.meta?.name === "string" && ir.meta.name.trim()
    ? ir.meta.name.trim()
    : "Custom Language";
  const langVersion = typeof ir?.meta?.version === "string" && ir.meta.version.trim()
    ? ir.meta.version.trim()
    : IR_VERSION;

  const safeTitle = escapeHtml(langName);
  const safeVersion = escapeHtml(langVersion);
  const safeSource = escapeHtml(String(code ?? ""));
  const serializedCompiledJs = escapeForInlineScript(JSON.stringify(String(compiledJs ?? "")));

  const faviconSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
    '<rect width="32" height="32" rx="8" fill="#161a22"/>' +
    '<path d="M9 10l6 6-6 6M17 22h6" stroke="#6ea8fe" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' +
    "</svg>";
  const faviconDataUri = `data:image/svg+xml,${encodeURIComponent(faviconSvg)}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — langbuildX App</title>
  <link rel="icon" type="image/svg+xml" href="${faviconDataUri}" />
  <style>
    :root {
      color-scheme: dark;
      --bg: #0f1115;
      --surface: #161a22;
      --surface-alt: #1d222d;
      --accent: #6ea8fe;
      --green: #4ade80;
      --amber: #fbbf24;
      --red: #f87171;
      --text: #edf2f7;
      --muted: #94a3b8;
      --border: rgba(148, 163, 184, 0.16);
      --font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      line-height: 1.5;
      padding: 24px 16px 40px;
    }

    .app {
      max-width: 920px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px 20px;
    }

    .brand {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .title {
      margin: 0;
      font-size: 1.25rem;
      font-weight: 700;
      letter-spacing: -0.01em;
    }

    .subtitle {
      font-size: 0.8125rem;
      color: var(--muted);
    }

    .btn-run {
      appearance: none;
      border: 1px solid rgba(110, 168, 254, 0.45);
      background: var(--accent);
      color: #0f1115;
      font: 600 0.875rem/1 var(--font-sans);
      padding: 10px 18px;
      border-radius: 8px;
      cursor: pointer;
      transition: filter 120ms ease, transform 80ms ease;
    }

    .btn-run:hover {
      filter: brightness(1.08);
    }

    .btn-run:active {
      transform: translateY(1px);
    }

    .grid {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 360px;
      gap: 16px;
      align-items: start;
    }

    @media (max-width: 780px) {
      .grid {
        grid-template-columns: 1fr;
      }
    }

    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
    }

    .panel-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 16px;
      background: var(--surface-alt);
      border-bottom: 1px solid var(--border);
      font-size: 0.8125rem;
      font-weight: 600;
      color: var(--muted);
      letter-spacing: 0.02em;
      text-transform: uppercase;
    }

    .status {
      font-weight: 600;
      text-transform: none;
      letter-spacing: 0;
      color: var(--green);
    }

    .status.error {
      color: var(--red);
    }

    .status.warn {
      color: var(--amber);
    }

    .console {
      margin: 0;
      padding: 16px;
      min-height: 240px;
      max-height: 360px;
      overflow: auto;
      font-family: var(--font-mono);
      font-size: 0.875rem;
      white-space: pre-wrap;
      word-break: break-word;
      color: var(--text);
    }

    .console-line {
      padding: 2px 0;
    }

    .console-empty {
      color: var(--muted);
      font-style: italic;
    }

    .console-error {
      color: var(--red);
      margin-top: 8px;
      padding: 8px 10px;
      background: rgba(248, 113, 113, 0.1);
      border: 1px solid rgba(248, 113, 113, 0.3);
      border-radius: 8px;
    }

    .canvas-wrap {
      padding: 16px;
      display: flex;
      justify-content: center;
      align-items: center;
      background: var(--bg);
    }

    canvas {
      display: block;
      width: 320px;
      height: 240px;
      max-width: 100%;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: #0b0d12;
    }

    details.source-panel summary {
      cursor: pointer;
      padding: 12px 16px;
      font-size: 0.875rem;
      font-weight: 600;
      color: var(--muted);
      background: var(--surface-alt);
      user-select: none;
    }

    details.source-panel[open] summary {
      border-bottom: 1px solid var(--border);
    }

    .source-code {
      margin: 0;
      padding: 16px;
      overflow: auto;
      font-family: var(--font-mono);
      font-size: 0.8125rem;
      color: var(--text);
      white-space: pre;
      background: var(--surface);
    }
  </style>
</head>
<body>
  <main class="app">
    <header class="header">
      <div class="brand">
        <h1 class="title">${safeTitle}</h1>
        <span class="subtitle">Offline standalone app &middot; langbuildX v${safeVersion}</span>
      </div>
      <button id="run-again" class="btn-run" type="button">Run Again</button>
    </header>

    <section class="grid">
      <div class="panel">
        <div class="panel-head">
          <span>Console Output</span>
          <span id="run-status" class="status">Ready</span>
        </div>
        <div id="console-output" class="console" role="log" aria-live="polite"></div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <span>Canvas (320&times;240)</span>
          <span id="step-count" class="subtitle">0 steps</span>
        </div>
        <div class="canvas-wrap">
          <canvas id="stage" width="320" height="240"></canvas>
        </div>
      </div>
    </section>

    <details class="panel source-panel">
      <summary>View Source Code</summary>
      <pre class="source-code"><code>${safeSource}</code></pre>
    </details>
  </main>

  <script>
    (() => {
      const COMPILED_JS = ${serializedCompiledJs};
      const MAX_STEPS = 10000;

      const consoleEl = document.getElementById("console-output");
      const statusEl = document.getElementById("run-status");
      const stepEl = document.getElementById("step-count");
      const runBtn = document.getElementById("run-again");
      const canvasEl = document.getElementById("stage");
      const ctx = canvasEl.getContext("2d");

      function formatValue(val) {
        if (val === null) return "null";
        if (val === undefined) return "undefined";
        if (typeof val === "object") {
          try {
            return JSON.stringify(val);
          } catch {
            return String(val);
          }
        }
        return String(val);
      }

      function clearOutput() {
        consoleEl.innerHTML = "";
        if (ctx) {
          ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
        }
        stepEl.textContent = "0 steps";
      }

      function appendLine(text) {
        const line = document.createElement("div");
        line.className = "console-line";
        line.textContent = text;
        consoleEl.appendChild(line);
      }

      function appendError(message) {
        const errBox = document.createElement("div");
        errBox.className = "console-error";
        errBox.textContent = message;
        consoleEl.appendChild(errBox);
      }

      function runProgram() {
        clearOutput();
        let steps = 0;

        const __print = (...args) => {
          appendLine(args.map(formatValue).join(" "));
        };

        const __step = () => {
          steps += 1;
          if (steps > MAX_STEPS) {
            throw new Error("Execution stopped: exceeded " + MAX_STEPS + " step limit (possible infinite loop).");
          }
        };

        const __canvas = {
          clear() {
            if (!ctx) return;
            ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
          },
          circle(x, y, r, color) {
            if (!ctx) return;
            ctx.save();
            ctx.beginPath();
            ctx.arc(Number(x) || 0, Number(y) || 0, Math.max(0, Number(r) || 0), 0, Math.PI * 2);
            ctx.fillStyle = color ? String(color) : "#6ea8fe";
            ctx.fill();
            ctx.restore();
          },
          rect(x, y, w, h, color) {
            if (!ctx) return;
            ctx.save();
            ctx.fillStyle = color ? String(color) : "#4ade80";
            ctx.fillRect(Number(x) || 0, Number(y) || 0, Number(w) || 0, Number(h) || 0);
            ctx.restore();
          },
          line(x1, y1, x2, y2, color) {
            if (!ctx) return;
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(Number(x1) || 0, Number(y1) || 0);
            ctx.lineTo(Number(x2) || 0, Number(y2) || 0);
            ctx.strokeStyle = color ? String(color) : "#fbbf24";
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
          },
        };

        try {
          const runner = new Function(
            "__print",
            "__step",
            "__canvas",
            "Math",
            "window",
            "document",
            "globalThis",
            "self",
            "fetch",
            "XMLHttpRequest",
            "localStorage",
            "sessionStorage",
            "indexedDB",
            "navigator",
            "location",
            "Function",
            '"use strict";\\nlet __line = 1;\\n' + COMPILED_JS
          );
          runner(
            __print,
            __step,
            __canvas,
            Math,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined
          );
          statusEl.textContent = "Finished";
          statusEl.className = "status";
          if (consoleEl.children.length === 0) {
            const empty = document.createElement("div");
            empty.className = "console-empty";
            empty.textContent = "Program finished with no console output.";
            consoleEl.appendChild(empty);
          }
        } catch (err) {
          statusEl.textContent = "Runtime Error";
          statusEl.className = "status error";
          appendError(err && err.message ? err.message : String(err));
        } finally {
          stepEl.textContent = steps + (steps === 1 ? " step" : " steps");
        }
      }

      runBtn.addEventListener("click", runProgram);
      runProgram();
    })();
  </script>
</body>
</html>
`;
}

/**
 * Generates a standalone offline HTML5 runner and saves it via platform saveFile().
 * Returns { saved, path, cancelled, error }.
 */
export async function exportStandaloneHTML(payload) {
  const html = buildStandaloneHTML(payload);
  const filename = `${slugifyName(payload?.ir?.meta?.name)}-app.html`;
  try {
    const result = await saveFile(filename, html, {
      name: "HTML Application",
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
