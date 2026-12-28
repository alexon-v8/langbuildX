/**
 * langbuildX — Workspace Persistence, Langpack Import/Export & Standalone HTML Exporter (v2)
 * Strictly zero-dependency ES2022 module.
 */

import { validateIR, migrateIR, cloneIR, IR_VERSION } from "./ir-schema.js";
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
 * Detects which runtime UIs should be bundled into an exported standalone HTML file.
 */
function detectActiveRuntimes(ir, artifacts) {
  const caps = Array.isArray(ir?.capabilities) ? new Set(ir.capabilities) : new Set();
  const a = artifacts && typeof artifacts === "object" ? artifacts : {};

  return {
    canvas: caps.has("canvas") || (Array.isArray(a.canvas) && a.canvas.length > 0),
    story:
      caps.has("story") ||
      (Array.isArray(a.story?.scenes) && a.story.scenes.length > 0),
    data:
      caps.has("data") ||
      (Array.isArray(a.data?.tables) && a.data.tables.length > 0) ||
      (Array.isArray(a.data?.views) && a.data.views.length > 0),
    audio:
      caps.has("music") ||
      caps.has("audio") ||
      (Array.isArray(a.audio?.events) && a.audio.events.length > 0),
    rules:
      caps.has("rules") ||
      (Array.isArray(a.rules?.triggers) && a.rules.triggers.length > 0) ||
      (a.rules?.states && typeof a.rules.states === "object" && Object.keys(a.rules.states).length > 0),
  };
}

/**
 * Loads and validates saved studio state from localStorage.
 * Transparently migrates v1.0.0 IRs to v2.0.0 with zero user prompts.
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

  const migratedIR = migrateIR(parsed.activeIR);
  const validation = validateIR(migratedIR);
  if (!validation.valid) {
    return null;
  }

  return {
    presetId: typeof parsed.presetId === "string" ? parsed.presetId : null,
    activeIR: migratedIR,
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
  const migratedIR = migrateIR(cloneIR(ir));
  const envelope = {
    format: "langbuildx-langpack",
    version: IR_VERSION,
    exportedAt: new Date().toISOString(),
    ir: migratedIR,
    sampleCode: String(sampleCode ?? ""),
    tests: Array.isArray(migratedIR?.tests) ? cloneIR(migratedIR.tests) : [],
  };

  const filename = `${slugifyName(migratedIR?.meta?.name)}.langpack.json`;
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
 * Transparently migrates v1.0.0 packs to v2.0.0 with zero user prompts.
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

  candidateIR = migrateIR(candidateIR);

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

// ---------------------------------------------------------------------------
// Standalone HTML runtime-selective CSS, markup, and inline JS builders
// ---------------------------------------------------------------------------

function buildCanvasCss() {
  return `
    .canvas-wrap { padding: 16px; display: flex; justify-content: center; align-items: center; background: var(--bg); }
    canvas#stage { display: block; width: 320px; height: 240px; max-width: 100%; border-radius: 8px; border: 1px solid var(--border); background: #0b0d12; }`;
}

function buildStoryCss() {
  return `
    .story-wrap { padding: 18px; display: flex; flex-direction: column; gap: 14px; }
    .story-title { margin: 0; font-size: 1.15rem; font-weight: 700; color: var(--text); }
    .story-flags { display: flex; flex-wrap: wrap; gap: 6px; }
    .story-flag { font-size: 0.72rem; font-weight: 600; padding: 3px 9px; border-radius: 999px; background: rgba(74, 222, 128, 0.14); color: var(--green); border: 1px solid rgba(74, 222, 128, 0.35); }
    .story-lines { display: flex; flex-direction: column; gap: 8px; color: var(--text); font-size: 0.95rem; line-height: 1.55; }
    .story-lines p { margin: 0; }
    .story-choices { display: flex; flex-direction: column; gap: 8px; margin-top: 4px; }
    .story-btn { text-align: left; padding: 10px 14px; border-radius: 8px; border: 1px solid rgba(110, 168, 254, 0.4); background: var(--surface-alt); color: var(--text); font: 600 0.875rem/1.3 var(--font-sans); cursor: pointer; }
    .story-btn:hover { background: rgba(110, 168, 254, 0.16); border-color: var(--accent); }
    .story-nav { display: flex; gap: 8px; padding-top: 10px; border-top: 1px solid var(--border); }
    .rt-btn-sec { appearance: none; border: 1px solid var(--border); background: var(--surface-alt); color: var(--muted); font: 600 0.78rem/1 var(--font-sans); padding: 7px 12px; border-radius: 7px; cursor: pointer; }
    .rt-btn-sec:hover:not(:disabled) { color: var(--text); border-color: var(--accent); }
    .rt-btn-sec:disabled { opacity: 0.45; cursor: not-allowed; }
    .rt-empty { color: var(--muted); font-size: 0.875rem; font-style: italic; margin: 0; }`;
}

function buildDataCss() {
  return `
    .data-wrap { padding: 16px; display: flex; flex-direction: column; gap: 14px; }
    .data-aggs { display: flex; flex-wrap: wrap; gap: 10px; }
    .data-pill { background: var(--surface-alt); border: 1px solid var(--border); border-radius: 10px; padding: 10px 14px; min-width: 120px; }
    .data-pill-label { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
    .data-pill-value { font-size: 1.2rem; font-weight: 700; color: var(--accent); font-family: var(--font-mono); margin-top: 2px; }
    .data-card { background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 12px; overflow-x: auto; }
    .data-card-title { margin: 0 0 10px; font-size: 0.84rem; font-weight: 600; color: var(--muted); }
    .data-table { width: 100%; border-collapse: collapse; font-size: 0.84rem; }
    .data-table th, .data-table td { text-align: left; padding: 7px 10px; border-bottom: 1px solid var(--border); }
    .data-table th { color: var(--accent); cursor: pointer; user-select: none; white-space: nowrap; }
    .data-table th:hover { text-decoration: underline; }
    .data-svg { width: 100%; max-width: 640px; height: auto; display: block; }
    .rt-empty { color: var(--muted); font-size: 0.875rem; font-style: italic; margin: 0; }`;
}

function buildAudioCss() {
  return `
    .audio-wrap { padding: 16px; display: flex; flex-direction: column; gap: 14px; }
    .audio-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
    .audio-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .audio-btn { appearance: none; border: 1px solid rgba(110, 168, 254, 0.45); background: var(--accent); color: #0f1115; font: 700 0.82rem/1 var(--font-sans); padding: 8px 14px; border-radius: 7px; cursor: pointer; }
    .audio-btn.stop { background: var(--surface-alt); color: var(--red); border-color: rgba(248, 113, 113, 0.4); }
    .audio-btn.loop { background: var(--surface-alt); color: var(--muted); border-color: var(--border); }
    .audio-btn.loop.active { color: var(--green); border-color: rgba(74, 222, 128, 0.5); }
    .audio-badge { font-family: var(--font-mono); font-size: 0.78rem; padding: 5px 10px; border-radius: 999px; background: var(--surface-alt); border: 1px solid var(--border); color: var(--amber); }
    .audio-grid { display: flex; flex-wrap: wrap; gap: 8px; }
    .audio-step { min-width: 64px; padding: 8px 10px; border-radius: 8px; background: var(--surface-alt); border: 1px solid var(--border); text-align: center; transition: transform 100ms ease, border-color 100ms ease, background 100ms ease; }
    .audio-step.active { border-color: var(--accent); background: rgba(110, 168, 254, 0.22); transform: translateY(-2px); }
    .audio-step-kind { font-size: 0.65rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
    .audio-step-label { font-family: var(--font-mono); font-size: 0.82rem; font-weight: 700; color: var(--text); margin-top: 2px; }
    .audio-step-beats { font-size: 0.68rem; color: var(--amber); margin-top: 2px; }
    .rt-empty { color: var(--muted); font-size: 0.875rem; font-style: italic; margin: 0; }`;
}

function buildRulesCss() {
  return `
    .rules-wrap { padding: 16px; display: flex; flex-direction: column; gap: 14px; }
    .rules-states { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 10px; }
    .rules-card { background: var(--surface-alt); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; transition: border-color 220ms ease, box-shadow 220ms ease; }
    .rules-card.pulse { border-color: var(--green); box-shadow: 0 0 0 2px rgba(74, 222, 128, 0.25); }
    .rules-card-key { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
    .rules-card-val { font-family: var(--font-mono); font-size: 0.98rem; font-weight: 700; color: var(--text); margin-top: 3px; word-break: break-word; }
    .rules-triggers { display: flex; flex-wrap: wrap; gap: 8px; }
    .rules-evt-btn { appearance: none; border: 1px solid rgba(251, 191, 36, 0.4); background: rgba(251, 191, 36, 0.1); color: var(--amber); font: 600 0.8rem/1 var(--font-sans); padding: 8px 12px; border-radius: 8px; cursor: pointer; }
    .rules-evt-btn:hover { background: rgba(251, 191, 36, 0.2); border-color: var(--amber); }
    .rules-log { max-height: 180px; overflow: auto; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; font-family: var(--font-mono); font-size: 0.78rem; display: flex; flex-direction: column; gap: 4px; }
    .rules-log-line { color: var(--text); }
    .rt-btn-sec { appearance: none; border: 1px solid var(--border); background: var(--surface-alt); color: var(--muted); font: 600 0.78rem/1 var(--font-sans); padding: 7px 12px; border-radius: 7px; cursor: pointer; align-self: flex-start; }
    .rt-btn-sec:hover { color: var(--text); border-color: var(--accent); }
    .rt-empty { color: var(--muted); font-size: 0.875rem; font-style: italic; margin: 0; }`;
}

function buildCanvasJs() {
  return `
      function renderCanvas(commands) {
        const canvasEl = document.getElementById("stage");
        if (!canvasEl) return;
        const ctx = canvasEl.getContext("2d");
        if (!ctx) return;
        ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
        for (const cmd of commands || []) {
          if (!cmd || typeof cmd !== "object") continue;
          if (cmd.type === "clear") {
            ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
          } else if (cmd.type === "circle") {
            ctx.save();
            ctx.beginPath();
            ctx.arc(Number(cmd.x) || 0, Number(cmd.y) || 0, Math.max(0, Number(cmd.r) || 0), 0, Math.PI * 2);
            ctx.fillStyle = cmd.color ? String(cmd.color) : "#6ea8fe";
            ctx.fill();
            ctx.restore();
          } else if (cmd.type === "rect") {
            ctx.save();
            ctx.fillStyle = cmd.color ? String(cmd.color) : "#4ade80";
            ctx.fillRect(Number(cmd.x) || 0, Number(cmd.y) || 0, Number(cmd.w) || 0, Number(cmd.h) || 0);
            ctx.restore();
          } else if (cmd.type === "line") {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(Number(cmd.x1) || 0, Number(cmd.y1) || 0);
            ctx.lineTo(Number(cmd.x2) || 0, Number(cmd.y2) || 0);
            ctx.strokeStyle = cmd.color ? String(cmd.color) : "#fbbf24";
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
          } else if (cmd.type === "text") {
            ctx.save();
            const sz = Number(cmd.size) || 14;
            ctx.font = sz + "px ui-sans-serif, system-ui, sans-serif";
            ctx.fillStyle = cmd.color ? String(cmd.color) : "#edf2f7";
            ctx.fillText(String(cmd.text ?? ""), Number(cmd.x) || 0, Number(cmd.y) || 0);
            ctx.restore();
          }
        }
      }`;
}

function buildStoryJs() {
  return `
      function renderStory(story) {
        const root = document.getElementById("story-root");
        if (!root) return;
        const scenes = Array.isArray(story && story.scenes) ? story.scenes : [];
        if (scenes.length === 0) {
          root.innerHTML = '<p class="rt-empty">No story scenes generated yet.</p>';
          return;
        }
        const byId = new Map(scenes.map((s) => [s.id, s]));
        let currentId = story.startScene && byId.has(story.startScene) ? story.startScene : scenes[0].id;
        let flags = Object.assign({}, story.initialFlags || {});
        let history = [];

        function draw() {
          root.innerHTML = "";
          const scene = byId.get(currentId) || scenes[0];
          const title = document.createElement("h3");
          title.className = "story-title";
          title.textContent = scene.title || scene.id;
          root.appendChild(title);

          const activeFlags = Object.keys(flags).filter((k) => Boolean(flags[k]));
          if (activeFlags.length > 0) {
            const flagBar = document.createElement("div");
            flagBar.className = "story-flags";
            for (const f of activeFlags) {
              const badge = document.createElement("span");
              badge.className = "story-flag";
              badge.textContent = f;
              flagBar.appendChild(badge);
            }
            root.appendChild(flagBar);
          }

          const linesEl = document.createElement("div");
          linesEl.className = "story-lines";
          for (const line of scene.lines || []) {
            const p = document.createElement("p");
            p.textContent = String(line);
            linesEl.appendChild(p);
          }
          root.appendChild(linesEl);

          const visibleChoices = (scene.choices || []).filter((c) => !c.ifFlag || Boolean(flags[c.ifFlag]));
          if (visibleChoices.length > 0) {
            const chEl = document.createElement("div");
            chEl.className = "story-choices";
            for (const c of visibleChoices) {
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "story-btn";
              btn.textContent = String(c.label || c.target);
              btn.addEventListener("click", () => {
                history.push({ id: currentId, flags: Object.assign({}, flags) });
                if (c.setFlag) flags[c.setFlag] = true;
                if (c.target && byId.has(c.target)) currentId = c.target;
                draw();
              });
              chEl.appendChild(btn);
            }
            root.appendChild(chEl);
          } else {
            const endP = document.createElement("p");
            endP.className = "rt-empty";
            endP.textContent = "The End.";
            root.appendChild(endP);
          }

          const nav = document.createElement("div");
          nav.className = "story-nav";
          const backBtn = document.createElement("button");
          backBtn.type = "button";
          backBtn.className = "rt-btn-sec";
          backBtn.textContent = "Back";
          backBtn.disabled = history.length === 0;
          backBtn.addEventListener("click", () => {
            const prev = history.pop();
            if (prev) {
              currentId = prev.id;
              flags = prev.flags;
              draw();
            }
          });
          const restartBtn = document.createElement("button");
          restartBtn.type = "button";
          restartBtn.className = "rt-btn-sec";
          restartBtn.textContent = "Restart Story";
          restartBtn.addEventListener("click", () => {
            history = [];
            flags = Object.assign({}, story.initialFlags || {});
            currentId = story.startScene && byId.has(story.startScene) ? story.startScene : scenes[0].id;
            draw();
          });
          nav.appendChild(backBtn);
          nav.appendChild(restartBtn);
          root.appendChild(nav);
        }

        draw();
      }`;
}

function buildDataJs() {
  return `
      function renderData(data) {
        const root = document.getElementById("data-root");
        if (!root) return;
        root.innerHTML = "";
        const tables = Array.isArray(data && data.tables) ? data.tables : [];
        const views = Array.isArray(data && data.views) ? data.views : [];
        if (tables.length === 0 && views.length === 0) {
          root.innerHTML = '<p class="rt-empty">No data views generated yet.</p>';
          return;
        }
        const byName = new Map(tables.map((t) => [t.name, t]));
        const aggs = views.filter((v) => v && v.type === "aggregate");
        if (aggs.length > 0) {
          const aggWrap = document.createElement("div");
          aggWrap.className = "data-aggs";
          for (const a of aggs) {
            const pill = document.createElement("div");
            pill.className = "data-pill";
            const lbl = document.createElement("div");
            lbl.className = "data-pill-label";
            lbl.textContent = a.title || a.aggOp || "Metric";
            const val = document.createElement("div");
            val.className = "data-pill-value";
            val.textContent = String(a.value ?? 0);
            pill.appendChild(lbl);
            pill.appendChild(val);
            aggWrap.appendChild(pill);
          }
          root.appendChild(aggWrap);
        }
        const chartViews = views.filter((v) => v && v.type === "bar_chart");
        for (const cv of chartViews) {
          const tbl = byName.get(cv.tableName) || tables[0];
          if (!tbl || !Array.isArray(tbl.rows) || tbl.rows.length === 0) continue;
          const card = document.createElement("div");
          card.className = "data-card";
          const title = document.createElement("h4");
          title.className = "data-card-title";
          title.textContent = cv.title || tbl.name;
          card.appendChild(title);
          const xKey = cv.xKey || tbl.columns[0] || "";
          const yKey = cv.yKey || tbl.columns[1] || tbl.columns[0] || "";
          const maxVal = Math.max(1, ...tbl.rows.map((r) => Math.max(0, Number(r[yKey]) || 0)));
          const svgNS = "http://www.w3.org/2000/svg";
          const w = 520, h = 210, padL = 36, padB = 34, padT = 22, padR = 16;
          const innerW = w - padL - padR, innerH = h - padT - padB;
          const svg = document.createElementNS(svgNS, "svg");
          svg.setAttribute("viewBox", "0 0 " + w + " " + h);
          svg.setAttribute("class", "data-svg");
          const barSlot = innerW / tbl.rows.length;
          const barW = Math.max(8, barSlot * 0.65);
          tbl.rows.forEach((row, idx) => {
            const v = Math.max(0, Number(row[yKey]) || 0);
            const bh = (v / maxVal) * innerH;
            const x = padL + idx * barSlot + (barSlot - barW) / 2;
            const y = padT + innerH - bh;
            const rect = document.createElementNS(svgNS, "rect");
            rect.setAttribute("x", String(x));
            rect.setAttribute("y", String(y));
            rect.setAttribute("width", String(barW));
            rect.setAttribute("height", String(Math.max(1, bh)));
            rect.setAttribute("rx", "4");
            rect.setAttribute("fill", "#6ea8fe");
            const tip = document.createElementNS(svgNS, "title");
            tip.textContent = String(row[xKey] ?? "") + ": " + String(row[yKey] ?? 0);
            rect.appendChild(tip);
            svg.appendChild(rect);
            const valTxt = document.createElementNS(svgNS, "text");
            valTxt.setAttribute("x", String(x + barW / 2));
            valTxt.setAttribute("y", String(Math.max(12, y - 5)));
            valTxt.setAttribute("text-anchor", "middle");
            valTxt.setAttribute("fill", "#edf2f7");
            valTxt.setAttribute("font-size", "10");
            valTxt.textContent = String(v);
            svg.appendChild(valTxt);
            const lblTxt = document.createElementNS(svgNS, "text");
            lblTxt.setAttribute("x", String(x + barW / 2));
            lblTxt.setAttribute("y", String(h - 12));
            lblTxt.setAttribute("text-anchor", "middle");
            lblTxt.setAttribute("fill", "#94a3b8");
            lblTxt.setAttribute("font-size", "10");
            lblTxt.textContent = String(row[xKey] ?? "").slice(0, 12);
            svg.appendChild(lblTxt);
          });
          card.appendChild(svg);
          root.appendChild(card);
        }
        const tableViews = views.filter((v) => v && v.type === "table");
        const tablesToRender = tableViews.length > 0
          ? tableViews.map((tv) => ({ title: tv.title, table: byName.get(tv.tableName) || tables[0] }))
          : tables.map((t) => ({ title: t.name, table: t }));
        for (const item of tablesToRender) {
          const tbl = item.table;
          if (!tbl) continue;
          const card = document.createElement("div");
          card.className = "data-card";
          const title = document.createElement("h4");
          title.className = "data-card-title";
          title.textContent = item.title || tbl.name;
          card.appendChild(title);
          let rows = Array.isArray(tbl.rows) ? tbl.rows.slice() : [];
          let sortCol = null, sortAsc = true;
          const tableEl = document.createElement("table");
          tableEl.className = "data-table";
          const thead = document.createElement("thead");
          const tbody = document.createElement("tbody");
          function drawRows() {
            tbody.innerHTML = "";
            for (const r of rows) {
              const tr = document.createElement("tr");
              for (const col of tbl.columns || []) {
                const td = document.createElement("td");
                td.textContent = r && r[col] !== undefined ? String(r[col]) : "";
                tr.appendChild(td);
              }
              tbody.appendChild(tr);
            }
          }
          const htr = document.createElement("tr");
          for (const col of tbl.columns || []) {
            const th = document.createElement("th");
            th.textContent = col;
            th.addEventListener("click", () => {
              sortAsc = sortCol === col ? !sortAsc : true;
              sortCol = col;
              rows.sort((a, b) => {
                const av = a && a[col], bv = b && b[col];
                const an = Number(av), bn = Number(bv);
                const cmp = Number.isFinite(an) && Number.isFinite(bn) ? an - bn : String(av ?? "").localeCompare(String(bv ?? ""));
                return sortAsc ? cmp : -cmp;
              });
              drawRows();
            });
            htr.appendChild(th);
          }
          thead.appendChild(htr);
          drawRows();
          tableEl.appendChild(thead);
          tableEl.appendChild(tbody);
          card.appendChild(tableEl);
          root.appendChild(card);
        }
      }`;
}

function buildAudioJs() {
  return `
      let activeAudioStop = null;
      function noteToFreq(pitch) {
        if (typeof pitch === "number" && Number.isFinite(pitch)) return pitch;
        const m = String(pitch || "C4").trim().match(/^([A-Ga-g])([#b]?)(-?\\d)?$/);
        if (!m) return Number(pitch) || 261.63;
        const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
        const acc = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
        const oct = m[3] !== undefined ? Number(m[3]) : 4;
        const midi = (oct + 1) * 12 + base + acc;
        return 440 * Math.pow(2, (midi - 69) / 12);
      }
      function renderAudio(audio) {
        if (activeAudioStop) { activeAudioStop(); activeAudioStop = null; }
        const root = document.getElementById("audio-root");
        if (!root) return;
        root.innerHTML = "";
        const events = Array.isArray(audio && audio.events) ? audio.events : [];
        if (events.length === 0) {
          root.innerHTML = '<p class="rt-empty">No audio events generated yet.</p>';
          return;
        }
        const bpm = Number(audio.tempo) || 120;
        let loopEnabled = Boolean(audio.loop);
        let timerId = null, playing = false, audioCtx = null;

        const bar = document.createElement("div");
        bar.className = "audio-bar";
        const ctrls = document.createElement("div");
        ctrls.className = "audio-controls";
        const playBtn = document.createElement("button");
        playBtn.type = "button"; playBtn.className = "audio-btn"; playBtn.textContent = "Play";
        const stopBtn = document.createElement("button");
        stopBtn.type = "button"; stopBtn.className = "audio-btn stop"; stopBtn.textContent = "Stop";
        const loopBtn = document.createElement("button");
        loopBtn.type = "button"; loopBtn.className = "audio-btn loop" + (loopEnabled ? " active" : "");
        loopBtn.textContent = loopEnabled ? "Loop: On" : "Loop: Off";
        ctrls.appendChild(playBtn); ctrls.appendChild(stopBtn); ctrls.appendChild(loopBtn);
        const badge = document.createElement("span");
        badge.className = "audio-badge"; badge.textContent = bpm + " BPM";
        bar.appendChild(ctrls); bar.appendChild(badge);
        root.appendChild(bar);

        const grid = document.createElement("div");
        grid.className = "audio-grid";
        const cells = events.map((ev) => {
          const cell = document.createElement("div");
          cell.className = "audio-step";
          const k = document.createElement("div"); k.className = "audio-step-kind"; k.textContent = ev.type;
          const l = document.createElement("div"); l.className = "audio-step-label";
          l.textContent = ev.type === "note" ? ev.pitch : ev.type === "chord" ? (ev.pitches || []).join(" ") : ev.type === "drum" ? ev.drum : "—";
          const b = document.createElement("div"); b.className = "audio-step-beats"; b.textContent = (ev.beats || 1) + "b";
          cell.appendChild(k); cell.appendChild(l); cell.appendChild(b);
          grid.appendChild(cell);
          return cell;
        });
        root.appendChild(grid);

        function ensureCtx() {
          if (audioCtx) return audioCtx;
          try {
            const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
            if (Ctor) audioCtx = new Ctor();
          } catch {}
          return audioCtx;
        }
        function triggerTone(ctx, freq, durSec) {
          const now = ctx.currentTime;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "triangle";
          osc.frequency.setValueAtTime(freq, now);
          gain.gain.setValueAtTime(0.001, now);
          gain.gain.exponentialRampToValueAtTime(0.18, now + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.001, now + Math.max(0.05, durSec));
          osc.connect(gain); gain.connect(ctx.destination);
          osc.start(now); osc.stop(now + durSec + 0.02);
        }
        function triggerDrum(ctx, kind) {
          const now = ctx.currentTime;
          if (kind === "kick") {
            const osc = ctx.createOscillator(); const g = ctx.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(140, now);
            osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
            g.gain.setValueAtTime(0.35, now);
            g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
            osc.connect(g); g.connect(ctx.destination);
            osc.start(now); osc.stop(now + 0.2);
          } else {
            const len = Math.floor(ctx.sampleRate * (kind === "snare" ? 0.15 : 0.06));
            const buf = ctx.createBuffer(1, len, ctx.sampleRate);
            const ch = buf.getChannelData(0);
            for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
            const src = ctx.createBufferSource(); src.buffer = buf;
            const g = ctx.createGain();
            g.gain.setValueAtTime(kind === "snare" ? 0.22 : 0.12, now);
            g.gain.exponentialRampToValueAtTime(0.001, now + (kind === "snare" ? 0.14 : 0.05));
            src.connect(g); g.connect(ctx.destination); src.start(now);
          }
        }
        function stop() {
          playing = false;
          if (timerId !== null) { clearTimeout(timerId); timerId = null; }
          cells.forEach((c) => c.classList.remove("active"));
        }
        function step(idx) {
          if (!playing) return;
          if (idx >= events.length) {
            if (loopEnabled) idx = 0;
            else { stop(); return; }
          }
          cells.forEach((c, i) => c.classList.toggle("active", i === idx));
          const ev = events[idx];
          const durMs = Math.max(80, (Number(ev.beats) || 1) * (60000 / bpm));
          const ctx = ensureCtx();
          if (ctx) {
            try {
              if (ctx.state === "suspended" && ctx.resume) ctx.resume();
              if (ev.type === "note") triggerTone(ctx, noteToFreq(ev.pitch), durMs / 1000);
              else if (ev.type === "chord") (ev.pitches || []).forEach((p) => triggerTone(ctx, noteToFreq(p), durMs / 1000));
              else if (ev.type === "drum") triggerDrum(ctx, ev.drum || "kick");
            } catch {}
          }
          timerId = setTimeout(() => step(idx + 1), durMs);
        }
        playBtn.addEventListener("click", () => { stop(); playing = true; step(0); });
        stopBtn.addEventListener("click", stop);
        loopBtn.addEventListener("click", () => {
          loopEnabled = !loopEnabled;
          loopBtn.classList.toggle("active", loopEnabled);
          loopBtn.textContent = loopEnabled ? "Loop: On" : "Loop: Off";
        });
        activeAudioStop = stop;
      }`;
}

function buildRulesJs() {
  return `
      function renderRules(rules) {
        const root = document.getElementById("rules-root");
        if (!root) return;
        const initStates = Object.assign({}, (rules && rules.states) || {});
        const triggers = Array.isArray(rules && rules.triggers) ? rules.triggers : [];
        if (Object.keys(initStates).length === 0 && triggers.length === 0) {
          root.innerHTML = '<p class="rt-empty">No states or triggers defined yet.</p>';
          return;
        }
        let liveStates = Object.assign({}, initStates);
        let log = Array.isArray(rules && rules.log) ? rules.log.slice() : [];
        let changed = new Set();

        function draw() {
          root.innerHTML = "";
          const keys = Object.keys(liveStates);
          if (keys.length > 0) {
            const grid = document.createElement("div");
            grid.className = "rules-states";
            for (const k of keys) {
              const card = document.createElement("div");
              card.className = "rules-card" + (changed.has(k) ? " pulse" : "");
              const ke = document.createElement("div"); ke.className = "rules-card-key"; ke.textContent = k;
              const ve = document.createElement("div"); ve.className = "rules-card-val"; ve.textContent = String(liveStates[k]);
              card.appendChild(ke); card.appendChild(ve); grid.appendChild(card);
            }
            root.appendChild(grid);
          }
          const uniqueEvents = [...new Set(triggers.map((t) => t.event).filter(Boolean))];
          if (uniqueEvents.length > 0) {
            const tWrap = document.createElement("div");
            tWrap.className = "rules-triggers";
            for (const evt of uniqueEvents) {
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "rules-evt-btn";
              btn.textContent = "Trigger: " + evt;
              btn.addEventListener("click", () => {
                changed = new Set();
                for (const trig of triggers) {
                  if (String(trig.event).toLowerCase() === String(evt).toLowerCase()) {
                    if (trig.setState && typeof trig.setState === "object") {
                      for (const [sk, sv] of Object.entries(trig.setState)) {
                        liveStates[sk] = sv;
                        changed.add(sk);
                      }
                    }
                    log.push("[" + evt + "] " + (trig.message || trig.actionLabel || "triggered"));
                  }
                }
                draw();
              });
              tWrap.appendChild(btn);
            }
            root.appendChild(tWrap);
          }
          const logBox = document.createElement("div");
          logBox.className = "rules-log";
          if (log.length === 0) {
            const empty = document.createElement("div"); empty.className = "rt-empty"; empty.textContent = "No events fired yet.";
            logBox.appendChild(empty);
          } else {
            for (const line of log) {
              const row = document.createElement("div"); row.className = "rules-log-line"; row.textContent = String(line);
              logBox.appendChild(row);
            }
          }
          root.appendChild(logBox);
          const resetBtn = document.createElement("button");
          resetBtn.type = "button"; resetBtn.className = "rt-btn-sec"; resetBtn.textContent = "Reset States";
          resetBtn.addEventListener("click", () => {
            liveStates = Object.assign({}, initStates);
            log = Array.isArray(rules && rules.log) ? rules.log.slice() : [];
            changed = new Set();
            draw();
          });
          root.appendChild(resetBtn);
        }
        draw();
      }`;
}

/**
 * Builds a complete, self-contained, zero-CDN offline HTML5 runner for a compiled program.
 * Bundles ONLY the minimal inline runtime CSS/JS needed for the language's active capabilities.
 */
export function buildStandaloneHTML({ ir, code, compiledJs, artifacts } = {}) {
  const migratedIR = ir && typeof ir === "object" ? migrateIR(ir) : null;
  const langName =
    typeof migratedIR?.meta?.name === "string" && migratedIR.meta.name.trim()
      ? migratedIR.meta.name.trim()
      : "Custom Language";
  const langVersion =
    typeof migratedIR?.meta?.version === "string" && migratedIR.meta.version.trim()
      ? migratedIR.meta.version.trim()
      : IR_VERSION;

  const active = detectActiveRuntimes(migratedIR, artifacts);
  const safeTitle = escapeHtml(langName);
  const safeVersion = escapeHtml(langVersion);
  const safeSource = escapeHtml(String(code ?? ""));
  const serializedCompiledJs = escapeForInlineScript(JSON.stringify(String(compiledJs ?? "")));
  const serializedFallbackArtifacts = escapeForInlineScript(
    JSON.stringify(artifacts && typeof artifacts === "object" ? artifacts : null)
  );

  const faviconSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
    '<rect width="32" height="32" rx="8" fill="#161a22"/>' +
    '<path d="M9 10l6 6-6 6M17 22h6" stroke="#6ea8fe" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' +
    "</svg>";
  const faviconDataUri = `data:image/svg+xml,${encodeURIComponent(faviconSvg)}`;

  const extraCss = [
    active.canvas ? buildCanvasCss() : "",
    active.story ? buildStoryCss() : "",
    active.data ? buildDataCss() : "",
    active.audio ? buildAudioCss() : "",
    active.rules ? buildRulesCss() : "",
  ]
    .filter(Boolean)
    .join("\n");

  const panels = [];
  if (active.canvas) {
    panels.push(`      <div class="panel">
        <div class="panel-head">
          <span>Canvas (320&times;240)</span>
          <span class="subtitle">2D Stage</span>
        </div>
        <div class="canvas-wrap">
          <canvas id="stage" width="320" height="240"></canvas>
        </div>
      </div>`);
  }
  if (active.story) {
    panels.push(`      <div class="panel">
        <div class="panel-head">
          <span>Interactive Story</span>
          <span class="subtitle">Play Story</span>
        </div>
        <div id="story-root" class="story-wrap"></div>
      </div>`);
  }
  if (active.data) {
    panels.push(`      <div class="panel">
        <div class="panel-head">
          <span>Data &amp; Chart</span>
          <span class="subtitle">Interactive Views</span>
        </div>
        <div id="data-root" class="data-wrap"></div>
      </div>`);
  }
  if (active.audio) {
    panels.push(`      <div class="panel">
        <div class="panel-head">
          <span>Audio Player</span>
          <span class="subtitle">Offline WebAudio Synth</span>
        </div>
        <div id="audio-root" class="audio-wrap"></div>
      </div>`);
  }
  if (active.rules) {
    panels.push(`      <div class="panel">
        <div class="panel-head">
          <span>Event Simulator</span>
          <span class="subtitle">Live States &amp; Triggers</span>
        </div>
        <div id="rules-root" class="rules-wrap"></div>
      </div>`);
  }

  const hasSidePanels = panels.length > 0;

  const extraJs = [
    active.canvas ? buildCanvasJs() : "",
    active.story ? buildStoryJs() : "",
    active.data ? buildDataJs() : "",
    active.audio ? buildAudioJs() : "",
    active.rules ? buildRulesJs() : "",
  ]
    .filter(Boolean)
    .join("\n");

  const renderCalls = [
    active.canvas ? "renderCanvas(useArtifacts.canvas);" : "",
    active.story ? "renderStory(useArtifacts.story);" : "",
    active.data ? "renderData(useArtifacts.data);" : "",
    active.audio ? "renderAudio(useArtifacts.audio);" : "",
    active.rules ? "renderRules(useArtifacts.rules);" : "",
  ]
    .filter(Boolean)
    .join("\n        ");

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

    * { box-sizing: border-box; }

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
      max-width: 960px;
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

    .brand { display: flex; flex-direction: column; gap: 2px; }
    .title { margin: 0; font-size: 1.25rem; font-weight: 700; letter-spacing: -0.01em; }
    .subtitle { font-size: 0.8125rem; color: var(--muted); }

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
    .btn-run:hover { filter: brightness(1.08); }
    .btn-run:active { transform: translateY(1px); }

    .grid {
      display: grid;
      grid-template-columns: ${hasSidePanels ? "minmax(0, 1fr) minmax(0, 1fr)" : "1fr"};
      gap: 16px;
      align-items: start;
    }
    @media (max-width: 780px) {
      .grid { grid-template-columns: 1fr; }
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

    .status { font-weight: 600; text-transform: none; letter-spacing: 0; color: var(--green); }
    .status.error { color: var(--red); }

    .console {
      margin: 0;
      padding: 16px;
      min-height: 180px;
      max-height: 360px;
      overflow: auto;
      font-family: var(--font-mono);
      font-size: 0.875rem;
      white-space: pre-wrap;
      word-break: break-word;
      color: var(--text);
    }
    .console-line { padding: 2px 0; }
    .console-empty { color: var(--muted); font-style: italic; }
    .console-error {
      color: var(--red);
      margin-top: 8px;
      padding: 8px 10px;
      background: rgba(248, 113, 113, 0.1);
      border: 1px solid rgba(248, 113, 113, 0.3);
      border-radius: 8px;
    }

    .side-stack { display: flex; flex-direction: column; gap: 16px; }

    details.source-panel summary {
      cursor: pointer;
      padding: 12px 16px;
      font-size: 0.875rem;
      font-weight: 600;
      color: var(--muted);
      background: var(--surface-alt);
      user-select: none;
    }
    details.source-panel[open] summary { border-bottom: 1px solid var(--border); }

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
${extraCss}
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
${hasSidePanels ? `      <div class="side-stack">\n${panels.join("\n")}\n      </div>\n` : ""}      <div class="panel">
        <div class="panel-head">
          <span>Console Output</span>
          <span><span id="run-status" class="status">Ready</span> &middot; <span id="step-count" class="subtitle">0 steps</span></span>
        </div>
        <div id="console-output" class="console" role="log" aria-live="polite"></div>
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
      const FALLBACK_ARTIFACTS = ${serializedFallbackArtifacts};
      const MAX_STEPS = 10000;

      const consoleEl = document.getElementById("console-output");
      const statusEl = document.getElementById("run-status");
      const stepEl = document.getElementById("step-count");
      const runBtn = document.getElementById("run-again");

      function formatValue(val) {
        if (val === null) return "null";
        if (val === undefined) return "undefined";
        if (typeof val === "object") {
          try { return JSON.stringify(val); } catch { return String(val); }
        }
        return String(val);
      }

      function coerceCell(val) {
        if (typeof val === "number" || typeof val === "boolean") return val;
        if (val === null || val === undefined) return "";
        const s = String(val).trim();
        if (s === "") return "";
        if (s.toLowerCase() === "true") return true;
        if (s.toLowerCase() === "false") return false;
        const n = Number(s);
        if (Number.isFinite(n) && /^-?\\d+(\\.\\d+)?$/.test(s)) return n;
        return s;
      }

      function parseCsvLine(line) {
        const out = []; let cur = ""; let q = null;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (q) {
            if (ch === "\\\\" && i + 1 < line.length) cur += line[++i];
            else if (ch === q) q = null;
            else cur += ch;
          } else if (ch === '"' || ch === "'") q = ch;
          else if (ch === ",") { out.push(cur.trim()); cur = ""; }
          else cur += ch;
        }
        out.push(cur.trim());
        return out;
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
${extraJs}

      function runProgram() {
        consoleEl.innerHTML = "";
        stepEl.textContent = "0 steps";
        let steps = 0;
        let currentScene = null;
        const __env = Object.create(null);

        const artifacts = {
          canvas: [],
          story: { startScene: null, scenes: [], initialFlags: {} },
          data: { tables: [], views: [] },
          audio: { tempo: 120, loop: false, events: [] },
          rules: { states: {}, triggers: [], log: [] },
        };

        const __print = (...args) => appendLine(args.map(formatValue).join(" "));
        const __step = () => {
          steps += 1;
          if (steps > MAX_STEPS) {
            throw new Error("Execution stopped: exceeded " + MAX_STEPS + " step limit (possible infinite loop).");
          }
        };

        const __canvas = {
          clear() { artifacts.canvas.push({ type: "clear" }); },
          circle(x, y, r, color) { artifacts.canvas.push({ type: "circle", x: Number(x) || 0, y: Number(y) || 0, r: Math.max(0, Number(r) || 0), color: color ? String(color) : "#6ea8fe" }); },
          rect(x, y, w, h, color) { artifacts.canvas.push({ type: "rect", x: Number(x) || 0, y: Number(y) || 0, w: Number(w) || 0, h: Number(h) || 0, color: color ? String(color) : "#4ade80" }); },
          line(x1, y1, x2, y2, color) { artifacts.canvas.push({ type: "line", x1: Number(x1) || 0, y1: Number(y1) || 0, x2: Number(x2) || 0, y2: Number(y2) || 0, color: color ? String(color) : "#fbbf24" }); },
          text(x, y, text, color, size) { artifacts.canvas.push({ type: "text", x: Number(x) || 0, y: Number(y) || 0, text: formatValue(text), color: color ? String(color) : "#edf2f7", size: Number(size) || 14 }); },
        };

        function ensureScene(id, title) {
          const cleanId = String(id ?? "start").trim() || "start";
          let s = artifacts.story.scenes.find((x) => x.id === cleanId);
          if (!s) {
            s = { id: cleanId, title: title !== undefined && title !== null && String(title).trim() ? String(title).trim() : cleanId, lines: [], choices: [] };
            artifacts.story.scenes.push(s);
          } else if (title !== undefined && title !== null && String(title).trim()) {
            s.title = String(title).trim();
          }
          if (artifacts.story.startScene === null) artifacts.story.startScene = s.id;
          return s;
        }
        const __story = {
          scene(id, title) { currentScene = ensureScene(id, title); return currentScene.id; },
          say(text) { if (!currentScene) currentScene = ensureScene("start", "Start"); currentScene.lines.push(formatValue(text)); },
          choice(label, target, ifFlag, setFlag) {
            if (!currentScene) currentScene = ensureScene("start", "Start");
            const entry = { label: formatValue(label), target: String(target ?? "").trim() };
            if (ifFlag !== undefined && ifFlag !== null && String(ifFlag).trim()) entry.ifFlag = String(ifFlag).trim();
            if (setFlag !== undefined && setFlag !== null && String(setFlag).trim()) entry.setFlag = String(setFlag).trim();
            currentScene.choices.push(entry);
          },
          ifChoice(flag, label, target, setFlag) { this.choice(label, target, flag, setFlag); },
          flag(name, value = true) { const k = String(name ?? "").trim(); if (k) artifacts.story.initialFlags[k] = Boolean(value); },
          goto(target) {
            const t = String(target ?? "").trim(); if (!t) return;
            if (!currentScene) artifacts.story.startScene = t;
            else currentScene.choices.push({ label: "Continue ->", target: t });
          },
        };

        function findTable(name) {
          if (name && String(name).trim()) {
            const f = artifacts.data.tables.find((t) => t.name === String(name).trim());
            if (f) return f;
          }
          return artifacts.data.tables.length > 0 ? artifacts.data.tables[artifacts.data.tables.length - 1] : null;
        }
        function ensureTable(name, cols = []) {
          const key = String(name ?? "data").trim() || "data";
          let t = artifacts.data.tables.find((x) => x.name === key);
          if (!t) { t = { name: key, columns: Array.isArray(cols) ? cols.map(String) : [], rows: [] }; artifacts.data.tables.push(t); }
          return t;
        }
        const __data = {
          load(name, sourceOrRows, columns) {
            const key = String(name ?? "data").trim() || "data";
            let cols = Array.isArray(columns) ? columns.map((c) => String(c).trim()).filter(Boolean) : typeof columns === "string" && columns.trim() ? parseCsvLine(columns).filter(Boolean) : [];
            let rows = [];
            if (typeof sourceOrRows === "string" && sourceOrRows.trim()) {
              const lines = sourceOrRows.replace(/\\r\\n/g, "\\n").split(/\\n|;/).map((l) => l.trim()).filter(Boolean);
              if (lines.length > 0) {
                const startIdx = cols.length === 0 ? 1 : 0;
                if (cols.length === 0) cols = parseCsvLine(lines[0]);
                for (let i = startIdx; i < lines.length; i++) {
                  const parts = parseCsvLine(lines[i]); const row = {};
                  cols.forEach((c, idx) => { row[c] = coerceCell(parts[idx]); });
                  rows.push(row);
                }
              }
            } else if (Array.isArray(sourceOrRows) && sourceOrRows.length > 0) {
              if (typeof sourceOrRows[0] === "object" && !Array.isArray(sourceOrRows[0])) {
                const cs = new Set(cols); sourceOrRows.forEach((it) => it && Object.keys(it).forEach((k) => cs.add(k))); cols = [...cs];
                rows = sourceOrRows.map((it) => { const r = {}; cols.forEach((c) => { r[c] = coerceCell(it ? it[c] : undefined); }); return r; });
              } else if (Array.isArray(sourceOrRows[0])) {
                const startIdx = cols.length === 0 ? 1 : 0;
                if (cols.length === 0) cols = sourceOrRows[0].map((v) => String(v).trim());
                for (let i = startIdx; i < sourceOrRows.length; i++) { const r = {}; cols.forEach((c, idx) => { r[c] = coerceCell(sourceOrRows[i][idx]); }); rows.push(r); }
              }
            }
            const idx = artifacts.data.tables.findIndex((x) => x.name === key);
            const tbl = { name: key, columns: cols, rows };
            if (idx >= 0) artifacts.data.tables[idx] = tbl; else artifacts.data.tables.push(tbl);
            return tbl.name;
          },
          addRow(tableName, rowData) {
            const tbl = ensureTable(tableName); const row = {};
            if (rowData && typeof rowData === "object" && !Array.isArray(rowData)) {
              for (const [k, v] of Object.entries(rowData)) { if (!tbl.columns.includes(k)) tbl.columns.push(k); row[k] = coerceCell(v); }
            } else {
              const parts = Array.isArray(rowData) ? rowData : parseCsvLine(String(rowData ?? ""));
              if (tbl.columns.length === 0) tbl.columns = parts.map((_, i) => "col" + (i + 1));
              tbl.columns.forEach((c, i) => { row[c] = coerceCell(parts[i]); });
            }
            tbl.rows.push(row); return tbl.name;
          },
          filter(tableName, fieldOrCond, op, value) {
            const tbl = findTable(tableName); if (!tbl) return tableName;
            let field, normOp, rhs;
            if (op !== undefined && value !== undefined) { field = String(fieldOrCond ?? "").trim(); normOp = String(op).trim().toLowerCase(); rhs = value; }
            else {
              const m = String(fieldOrCond ?? "").trim().match(/^([^\\s]+)\\s*(===|!==|==|!=|>=|<=|>|<|=|contains)\\s*(.+)$/i);
              if (!m) return tbl.name;
              field = m[1]; normOp = m[2].toLowerCase(); rhs = m[3].replace(/^["']|["']$/g, ""); rhs = coerceCell(rhs);
            }
            tbl.rows = tbl.rows.filter((r) => {
              const lv = r ? r[field] : undefined; const ln = Number(lv), rn = Number(rhs);
              const bothNum = lv !== "" && rhs !== "" && Number.isFinite(ln) && Number.isFinite(rn);
              const ls = String(lv ?? "").toLowerCase(), rs = String(rhs ?? "").toLowerCase();
              if (normOp === ">") return bothNum ? ln > rn : ls > rs;
              if (normOp === ">=") return bothNum ? ln >= rn : ls >= rs;
              if (normOp === "<") return bothNum ? ln < rn : ls < rs;
              if (normOp === "<=") return bothNum ? ln <= rn : ls <= rs;
              if (normOp === "=" || normOp === "==" || normOp === "===") return bothNum ? ln === rn : ls === rs;
              if (normOp === "!=" || normOp === "!==") return bothNum ? ln !== rn : ls !== rs;
              if (normOp === "contains") return ls.includes(rs);
              return true;
            });
            return tbl.name;
          },
          sort(tableName, field, dir = "asc") {
            const tbl = findTable(tableName); if (!tbl) return tableName;
            const desc = /^(desc|descending|down|high|reverse)$/i.test(String(dir ?? "asc").trim());
            tbl.rows = tbl.rows.slice().sort((a, b) => {
              const av = a && a[field], bv = b && b[field]; const an = Number(av), bn = Number(bv);
              const cmp = Number.isFinite(an) && Number.isFinite(bn) ? an - bn : String(av ?? "").localeCompare(String(bv ?? ""));
              return desc ? -cmp : cmp;
            });
            return tbl.name;
          },
          aggregate(tableName, op, field, title) {
            const tbl = findTable(tableName); if (!tbl) return 0;
            const rawOp = String(op ?? "count").trim().toLowerCase();
            const normOp = rawOp === "mean" || rawOp === "average" ? "avg" : rawOp === "total" ? "sum" : rawOp;
            const key = String(field ?? "").trim();
            let val = 0;
            if (normOp === "count") val = tbl.rows.length;
            else {
              const nums = tbl.rows.map((r) => Number(r && r[key])).filter((n) => Number.isFinite(n));
              if (nums.length > 0) {
                if (normOp === "sum") val = nums.reduce((a, b) => a + b, 0);
                else if (normOp === "avg") val = nums.reduce((a, b) => a + b, 0) / nums.length;
                else if (normOp === "min") val = Math.min(...nums);
                else if (normOp === "max") val = Math.max(...nums);
                val = Math.round(val * 10000) / 10000;
              }
            }
            artifacts.data.views.push({ type: "aggregate", title: title ? String(title) : normOp + "(" + (key || "*") + ")", tableName: tbl.name, aggOp: normOp, value: val });
            return val;
          },
          table(tableName, title) {
            const tbl = findTable(tableName); if (!tbl) return null;
            artifacts.data.views.push({ type: "table", title: title ? String(title) : tbl.name, tableName: tbl.name });
            return tbl.name;
          },
          barChart(tableName, xKey, yKey, title) {
            const tbl = findTable(tableName); if (!tbl) return null;
            const rx = xKey ? String(xKey).trim() : tbl.columns[0] || "";
            let ry = yKey ? String(yKey).trim() : "";
            if (!ry) ry = tbl.columns.find((c) => c !== rx && tbl.rows.some((r) => r && Number.isFinite(Number(r[c])))) || tbl.columns[1] || tbl.columns[0] || "";
            artifacts.data.views.push({ type: "bar_chart", title: title ? String(title) : tbl.name + ": " + ry + " by " + rx, tableName: tbl.name, xKey: rx, yKey: ry });
            return tbl.name;
          },
        };

        const __audio = {
          tempo(bpm) { const n = Number(bpm); if (Number.isFinite(n)) artifacts.audio.tempo = Math.max(30, Math.min(300, Math.round(n))); },
          loop(flag = true) { artifacts.audio.loop = Boolean(flag); },
          note(pitch, beats = 1) { artifacts.audio.events.push({ type: "note", pitch: String(pitch ?? "C4").trim(), beats: Number(beats) || 1 }); },
          chord(pitches, beats = 1) {
            const list = Array.isArray(pitches) ? pitches.map(String) : String(pitches ?? "C4 E4 G4").split(/[\\s,]+/).filter(Boolean);
            artifacts.audio.events.push({ type: "chord", pitches: list, beats: Number(beats) || 1 });
          },
          drum(drum, beats = 0.5) { artifacts.audio.events.push({ type: "drum", drum: String(drum ?? "kick").trim().toLowerCase(), beats: Number(beats) || 0.5 }); },
          rest(beats = 1) { artifacts.audio.events.push({ type: "rest", beats: Number(beats) || 1 }); },
        };

        const __rules = {
          state(name, value) { const k = String(name ?? "").trim(); if (k) artifacts.rules.states[k] = value; },
          transition(name, value, msg) {
            const k = String(name ?? "").trim(); if (!k) return;
            const prev = artifacts.rules.states[k]; artifacts.rules.states[k] = value;
            artifacts.rules.log.push(msg ? formatValue(msg) : k + ": " + formatValue(prev) + " -> " + formatValue(value));
          },
          on(evt, label, setState, msg) {
            const e = String(evt ?? "").trim(); if (!e) return;
            const entry = { event: e, actionLabel: formatValue(label || msg || "triggered") };
            if (setState && typeof setState === "object") entry.setState = Object.assign({}, setState);
            if (msg !== undefined && msg !== null && String(msg).trim()) entry.message = formatValue(msg);
            artifacts.rules.triggers.push(entry);
          },
          emit(evt) {
            const e = String(evt ?? "").trim(); if (!e) return 0;
            let n = 0;
            for (const trig of artifacts.rules.triggers) {
              if (String(trig.event).toLowerCase() === e.toLowerCase()) {
                n += 1;
                if (trig.setState && typeof trig.setState === "object") Object.assign(artifacts.rules.states, trig.setState);
                artifacts.rules.log.push("[" + e + "] " + (trig.message || trig.actionLabel));
              }
            }
            if (n === 0) artifacts.rules.log.push("[" + e + "] (no matching trigger)");
            return n;
          },
        };

        let useArtifacts = artifacts;
        try {
          const hasEnvDecl = /\\b(?:const|let|var)\\s+__env\\b/.test(COMPILED_JS);
          const prefix = hasEnvDecl
            ? '"use strict";\\nlet __line = 1;\\n'
            : '"use strict";\\nlet __line = 1;\\nconst __env = Object.create(null);\\n';
          const runner = new Function(
            "__print",
            "__step",
            "__canvas",
            "__story",
            "__data",
            "__audio",
            "__rules",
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
            prefix + COMPILED_JS
          );
          runner(
            __print,
            __step,
            __canvas,
            __story,
            __data,
            __audio,
            __rules,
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
          if (FALLBACK_ARTIFACTS && typeof FALLBACK_ARTIFACTS === "object") {
            useArtifacts = FALLBACK_ARTIFACTS;
          }
        } finally {
          stepEl.textContent = steps + (steps === 1 ? " step" : " steps");
        }

        if (FALLBACK_ARTIFACTS && !COMPILED_JS.trim()) {
          useArtifacts = FALLBACK_ARTIFACTS;
        }
        void __env;
        ${renderCalls}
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
