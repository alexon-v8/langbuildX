/**
 * langbuildX — Generic Host Output Panel & Strict Payload Validator
 * Validates EVERY worker message payload strictly on the main thread before rendering:
 * types, array bounds, finite numbers, string lengths, and sanitizeViewDescriptor()
 * from ../lang-host.js.
 * Renders all 4 generic host primitives via safe DOM / SVG builders (ZERO raw innerHTML!):
 *   1. print / log console stream
 *   2. canvas (clear, rect, circle, line, poly, text, setStyle) + 60fps onTick loop
 *   3. audio (tone, noise, sequence) via WebAudio (gracefully silent in headless browsers)
 *   4. view (cards, table, track, grid, strictly allowlisted svg, controls -> onAction)
 */

import { sanitizeViewDescriptor, SVG_ALLOWED_TAGS, SVG_ALLOWED_ATTRS } from "../lang-host.js";
import { createSandboxSession } from "../sandbox.js";
import {
  getState,
  el,
  setStatus,
  showToast,
} from "../state.js";
import {
  getEditorValue,
  updateEditorChrome,
  formatGeneratedJsWithLineMap,
  setGeneratedJsText,
  refreshTestsSummary,
} from "./editor-panel.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const MAX_OUTPUT_LINES = 500;
const MAX_CANVAS_CMDS = 2000;
const MAX_AUDIO_CMDS = 128;
const MAX_VIEWS = 64;
const MAX_STR_LEN = 2000;

const dom = {};
let hooks = {
  onInspectInProIde: () => {},
  onAfterRun: () => {},
};

let activeSession = null;
let tickRafId = null;
let lastTickTime = 0;
let audioCtx = null;

// Interactive input state forwarded to worker onTick(dt, input)
const inputState = {
  keysDown: new Set(),
  keysPressed: new Set(),
  pointer: { x: 0, y: 0, down: false },
};

// Canvas drawing style state
const canvasStyle = {
  fill: "#6ea8fe",
  stroke: "#edf2f7",
  lineWidth: 2,
  font: "14px system-ui, sans-serif",
};

function clampStr(val, max = MAX_STR_LEN) {
  const s = String(val ?? "");
  return s.length > max ? s.slice(0, max) : s;
}

function safeNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function safeColor(val, fallback = "#6ea8fe") {
  if (typeof val !== "string") return fallback;
  const s = val.trim();
  if (!s || s.length > 64) return fallback;
  if (/[;<>{}()\\]/.test(s) && !/^rgba?\([^)]+\)$/i.test(s) && !/^hsla?\([^)]+\)$/i.test(s)) {
    return fallback;
  }
  return s;
}

// ---------------------------------------------------------------------------
// Strict Payload Validation (Main Thread)
// ---------------------------------------------------------------------------

function validateOutputLines(rawOutput, rawLogs) {
  const lines = [];
  if (Array.isArray(rawOutput)) {
    for (let i = 0; i < Math.min(rawOutput.length, MAX_OUTPUT_LINES); i++) {
      lines.push({ level: "print", text: clampStr(rawOutput[i]) });
    }
  }
  if (Array.isArray(rawLogs)) {
    for (let i = 0; i < Math.min(rawLogs.length, MAX_OUTPUT_LINES); i++) {
      const entry = rawLogs[i];
      if (!entry || typeof entry !== "object") continue;
      const lvl = ["info", "warn", "error", "debug"].includes(entry.level) ? entry.level : "info";
      lines.push({ level: lvl, text: clampStr(entry.message ?? entry.msg ?? "") });
    }
  }
  return lines;
}

function validateCanvasCommands(raw) {
  if (!Array.isArray(raw)) return [];
  const valid = [];
  const cap = Math.min(raw.length, MAX_CANVAS_CMDS);
  for (let i = 0; i < cap; i++) {
    const cmd = raw[i];
    if (!cmd || typeof cmd !== "object" || typeof cmd.op !== "string") continue;
    switch (cmd.op) {
      case "clear":
        valid.push({ op: "clear", color: cmd.color ? safeColor(cmd.color, "#0b0d12") : null });
        break;
      case "rect":
        valid.push({
          op: "rect",
          x: safeNum(cmd.x),
          y: safeNum(cmd.y),
          w: safeNum(cmd.w),
          h: safeNum(cmd.h),
          color: cmd.color ? safeColor(cmd.color) : null,
        });
        break;
      case "circle":
        valid.push({
          op: "circle",
          x: safeNum(cmd.x),
          y: safeNum(cmd.y),
          r: Math.max(0, safeNum(cmd.r, 5)),
          color: cmd.color ? safeColor(cmd.color) : null,
        });
        break;
      case "line":
        valid.push({
          op: "line",
          x1: safeNum(cmd.x1),
          y1: safeNum(cmd.y1),
          x2: safeNum(cmd.x2),
          y2: safeNum(cmd.y2),
          color: cmd.color ? safeColor(cmd.color) : null,
        });
        break;
      case "poly":
        if (Array.isArray(cmd.points)) {
          const pts = [];
          for (let j = 0; j < Math.min(cmd.points.length, 200); j++) {
            const p = cmd.points[j];
            if (Array.isArray(p) && p.length >= 2) {
              pts.push([safeNum(p[0]), safeNum(p[1])]);
            } else if (p && typeof p === "object") {
              pts.push([safeNum(p.x), safeNum(p.y)]);
            }
          }
          if (pts.length >= 2) {
            valid.push({ op: "poly", points: pts, color: cmd.color ? safeColor(cmd.color) : null });
          }
        }
        break;
      case "text":
        valid.push({
          op: "text",
          x: safeNum(cmd.x),
          y: safeNum(cmd.y),
          str: clampStr(cmd.str ?? cmd.text ?? "", 256),
          color: cmd.color ? safeColor(cmd.color, "#edf2f7") : null,
          size: Math.max(6, Math.min(96, safeNum(cmd.size, 14))),
        });
        break;
      case "setStyle":
        valid.push({
          op: "setStyle",
          fill: cmd.fill ? safeColor(cmd.fill) : null,
          stroke: cmd.stroke ? safeColor(cmd.stroke) : null,
          lineWidth: Number.isFinite(Number(cmd.lineWidth))
            ? Math.max(0.5, Math.min(20, Number(cmd.lineWidth)))
            : null,
          font: typeof cmd.font === "string" && cmd.font.length <= 80 ? cmd.font : null,
        });
        break;
      default:
        break;
    }
  }
  return valid;
}

function validateAudioCommands(raw) {
  if (!Array.isArray(raw)) return [];
  const valid = [];
  for (let i = 0; i < Math.min(raw.length, MAX_AUDIO_CMDS); i++) {
    const cmd = raw[i];
    if (!cmd || typeof cmd !== "object" || typeof cmd.op !== "string") continue;
    if (cmd.op === "tone") {
      const wave = ["sine", "square", "sawtooth", "triangle"].includes(cmd.wave) ? cmd.wave : "sine";
      valid.push({
        op: "tone",
        freq: Math.max(20, Math.min(12000, safeNum(cmd.freq, 440))),
        durationMs: Math.max(10, Math.min(5000, safeNum(cmd.durationMs, 180))),
        wave,
        gain: Math.max(0, Math.min(0.6, safeNum(cmd.gain, 0.15))),
      });
    } else if (cmd.op === "noise") {
      valid.push({
        op: "noise",
        durationMs: Math.max(10, Math.min(2000, safeNum(cmd.durationMs, 120))),
        gain: Math.max(0, Math.min(0.5, safeNum(cmd.gain, 0.1))),
      });
    } else if (cmd.op === "sequence" && Array.isArray(cmd.events)) {
      const evs = [];
      for (let j = 0; j < Math.min(cmd.events.length, 64); j++) {
        const e = cmd.events[j];
        if (!e || typeof e !== "object") continue;
        evs.push({
          delayMs: Math.max(0, Math.min(10000, safeNum(e.delayMs, j * 150))),
          freq: Math.max(20, Math.min(12000, safeNum(e.freq, 440))),
          durationMs: Math.max(10, Math.min(3000, safeNum(e.durationMs, 140))),
          wave: ["sine", "square", "sawtooth", "triangle"].includes(e.wave) ? e.wave : "sine",
          gain: Math.max(0, Math.min(0.6, safeNum(e.gain, 0.12))),
        });
      }
      valid.push({ op: "sequence", events: evs });
    }
  }
  return valid;
}

function validateViews(raw) {
  if (!Array.isArray(raw)) return [];
  const valid = [];
  for (let i = 0; i < Math.min(raw.length, MAX_VIEWS); i++) {
    const desc = sanitizeViewDescriptor(raw[i]);
    if (desc) valid.push(desc);
  }
  return valid;
}

// ---------------------------------------------------------------------------
// Generic Canvas Renderer
// ---------------------------------------------------------------------------

function applyCanvasCommands(canvas, commands) {
  if (!canvas || typeof canvas.getContext !== "function") return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  for (const cmd of commands) {
    switch (cmd.op) {
      case "clear":
        ctx.fillStyle = cmd.color || "#0b0d12";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        break;
      case "setStyle":
        if (cmd.fill) canvasStyle.fill = cmd.fill;
        if (cmd.stroke) canvasStyle.stroke = cmd.stroke;
        if (cmd.lineWidth !== null) canvasStyle.lineWidth = cmd.lineWidth;
        if (cmd.font) canvasStyle.font = cmd.font;
        break;
      case "rect":
        ctx.fillStyle = cmd.color || canvasStyle.fill;
        ctx.fillRect(cmd.x, cmd.y, cmd.w, cmd.h);
        break;
      case "circle":
        ctx.beginPath();
        ctx.arc(cmd.x, cmd.y, cmd.r, 0, Math.PI * 2);
        ctx.fillStyle = cmd.color || canvasStyle.fill;
        ctx.fill();
        break;
      case "line":
        ctx.beginPath();
        ctx.moveTo(cmd.x1, cmd.y1);
        ctx.lineTo(cmd.x2, cmd.y2);
        ctx.strokeStyle = cmd.color || canvasStyle.stroke;
        ctx.lineWidth = canvasStyle.lineWidth;
        ctx.stroke();
        break;
      case "poly":
        if (cmd.points.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(cmd.points[0][0], cmd.points[0][1]);
          for (let i = 1; i < cmd.points.length; i++) {
            ctx.lineTo(cmd.points[i][0], cmd.points[i][1]);
          }
          ctx.closePath();
          ctx.fillStyle = cmd.color || canvasStyle.fill;
          ctx.fill();
        }
        break;
      case "text":
        ctx.fillStyle = cmd.color || canvasStyle.stroke;
        ctx.font = `${cmd.size}px system-ui, sans-serif`;
        ctx.fillText(cmd.str, cmd.x, cmd.y);
        break;
      default:
        break;
    }
  }
}

function clearCanvasSurface() {
  if (!dom.canvas) return;
  const ctx = dom.canvas.getContext?.("2d");
  if (!ctx) return;
  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, dom.canvas.width, dom.canvas.height);
}

// ---------------------------------------------------------------------------
// Generic WebAudio Synthesizer (gracefully silent in headless browsers)
// ---------------------------------------------------------------------------

function playAudioCommands(commands) {
  if (!commands.length) return;
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioCtx) audioCtx = new AudioCtor();
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    const now = audioCtx.currentTime;

    for (const cmd of commands) {
      if (cmd.op === "tone") {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = cmd.wave;
        osc.frequency.setValueAtTime(cmd.freq, now);
        gain.gain.setValueAtTime(cmd.gain, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + cmd.durationMs / 1000);
        osc.connect(gain).connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + cmd.durationMs / 1000 + 0.02);
      } else if (cmd.op === "noise") {
        const len = Math.max(1, Math.floor(audioCtx.sampleRate * (cmd.durationMs / 1000)));
        const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        const src = audioCtx.createBufferSource();
        src.buffer = buf;
        const gain = audioCtx.createGain();
        gain.gain.setValueAtTime(cmd.gain, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + cmd.durationMs / 1000);
        src.connect(gain).connect(audioCtx.destination);
        src.start(now);
      } else if (cmd.op === "sequence") {
        for (const ev of cmd.events) {
          const t0 = now + ev.delayMs / 1000;
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = ev.wave;
          osc.frequency.setValueAtTime(ev.freq, t0);
          gain.gain.setValueAtTime(ev.gain, t0);
          gain.gain.exponentialRampToValueAtTime(0.0001, t0 + ev.durationMs / 1000);
          osc.connect(gain).connect(audioCtx.destination);
          osc.start(t0);
          osc.stop(t0 + ev.durationMs / 1000 + 0.02);
        }
      }
    }
  } catch {
    // Gracefully silent in headless browsers or restricted autoplay contexts
  }
}

// ---------------------------------------------------------------------------
// Generic Safe Declarative View Renderer (ZERO raw innerHTML!)
// ---------------------------------------------------------------------------

function buildSafeSvg(desc) {
  const w = Math.max(1, Math.min(2000, safeNum(desc.width, 320)));
  const h = Math.max(1, Math.min(2000, safeNum(desc.height, 200)));
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", typeof desc.viewBox === "string" ? desc.viewBox : `0 0 ${w} ${h}`);
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", String(h));
  svg.setAttribute("class", "host-view-svg");

  const allowedTags = SVG_ALLOWED_TAGS instanceof Set ? SVG_ALLOWED_TAGS : new Set(["rect", "circle", "line", "path", "text", "polygon"]);
  const allowedAttrs = SVG_ALLOWED_ATTRS instanceof Set
    ? SVG_ALLOWED_ATTRS
    : new Set(["x", "y", "x1", "y1", "x2", "y2", "width", "height", "cx", "cy", "r", "d", "points", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "opacity", "transform", "font-size", "text-anchor"]);

  const elements = Array.isArray(desc.elements) ? desc.elements : [];
  for (const elem of elements.slice(0, 200)) {
    if (!elem || typeof elem !== "object") continue;
    const tag = String(elem.tag || "").toLowerCase();
    if (!allowedTags.has(tag)) continue;

    const node = document.createElementNS(SVG_NS, tag);
    const attrs = elem.attrs && typeof elem.attrs === "object" ? elem.attrs : {};
    for (const [k, v] of Object.entries(attrs)) {
      const key = String(k).toLowerCase();
      // Defense-in-depth: strictly reject on*, style, href, xlink:href, javascript:, data:
      if (key.startsWith("on") || key === "style" || key === "href" || key === "xlink:href") continue;
      if (!allowedAttrs.has(key)) continue;
      const valStr = clampStr(v, 500);
      if (/javascript:|data:\s*text\/html/i.test(valStr)) continue;
      node.setAttribute(key, valStr);
    }
    if (tag === "text" && elem.text !== undefined) {
      node.textContent = clampStr(elem.text, 256);
    }
    svg.appendChild(node);
  }
  return svg;
}

function renderViewBlock(desc, onAction) {
  const wrap = el("div", `host-view host-view-${desc.type}`);
  if (desc.title) {
    wrap.appendChild(el("div", "host-view-title", clampStr(desc.title, 160)));
  }

  switch (desc.type) {
    case "cards": {
      const grid = el("div", "host-cards-grid");
      const items = Array.isArray(desc.items) ? desc.items : [];
      for (const item of items) {
        const card = el("div", "host-card");
        if (item.label) card.appendChild(el("div", "host-card-label", clampStr(item.label, 120)));
        if (item.value !== undefined) card.appendChild(el("div", "host-card-value", clampStr(item.value, 240)));
        if (item.badge) card.appendChild(el("span", "host-card-badge", clampStr(item.badge, 60)));
        if (item.detail) card.appendChild(el("div", "host-card-detail", clampStr(item.detail, 240)));
        grid.appendChild(card);
      }
      wrap.appendChild(grid);
      break;
    }
    case "table": {
      const tableWrap = el("div", "host-table-wrap");
      const table = el("table", "host-table");
      const headers = Array.isArray(desc.headers) ? desc.headers : [];
      if (headers.length > 0) {
        const thead = document.createElement("thead");
        const tr = document.createElement("tr");
        for (const h of headers) tr.appendChild(el("th", null, clampStr(h, 120)));
        thead.appendChild(tr);
        table.appendChild(thead);
      }
      const tbody = document.createElement("tbody");
      const rows = Array.isArray(desc.rows) ? desc.rows : [];
      for (const r of rows) {
        if (!Array.isArray(r)) continue;
        const tr = document.createElement("tr");
        for (const cell of r) tr.appendChild(el("td", null, clampStr(cell, 240)));
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      wrap.appendChild(tableWrap);
      break;
    }
    case "track": {
      const list = el("div", "host-track-list");
      const lanes = Array.isArray(desc.lanes) ? desc.lanes : [];
      for (const lane of lanes) {
        const row = el("div", "host-track-lane");
        row.appendChild(el("span", "host-track-label", clampStr(lane.label || "", 80)));
        const bar = el("div", "host-track-bar");
        const steps = Array.isArray(lane.steps) ? lane.steps : [];
        for (const step of steps) {
          const cell = el("span", `host-track-step${step ? " is-on" : ""}`);
          if (typeof step === "string") cell.textContent = clampStr(step, 8);
          bar.appendChild(cell);
        }
        row.appendChild(bar);
        list.appendChild(row);
      }
      wrap.appendChild(list);
      break;
    }
    case "grid": {
      const cols = Math.max(1, Math.min(24, safeNum(desc.cols, 2)));
      const grid = el("div", "host-grid");
      grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      const cells = Array.isArray(desc.cells) ? desc.cells : [];
      for (const c of cells) {
        const text = typeof c === "object" && c !== null ? (c.label ?? c.value ?? "") : c;
        const cell = el("div", "host-grid-cell", clampStr(text, 120));
        if (typeof c === "object" && c?.highlight) cell.classList.add("is-highlight");
        grid.appendChild(cell);
      }
      wrap.appendChild(grid);
      break;
    }
    case "svg": {
      wrap.appendChild(buildSafeSvg(desc));
      break;
    }
    case "controls": {
      const row = el("div", "host-controls-row");
      const buttons = Array.isArray(desc.items)
        ? desc.items
        : Array.isArray(desc.buttons)
          ? desc.buttons
          : [];
      for (const b of buttons) {
        if (!b || typeof b !== "object") continue;
        const btn = el("button", "secondary-btn host-control-btn", clampStr(b.label || b.id || "Action", 80));
        btn.type = "button";
        const actionId = clampStr(b.id || b.label || "", 120);
        btn.addEventListener("click", () => onAction(actionId));
        row.appendChild(btn);
      }
      wrap.appendChild(row);
      break;
    }
    default:
      return null;
  }

  return wrap;
}

export function renderViews(views) {
  if (!dom.viewsMount) return;
  dom.viewsMount.textContent = "";
  if (!Array.isArray(views) || views.length === 0) {
    const empty = el("div", "empty-state");
    empty.appendChild(el("p", null, "No declarative views emitted yet."));
    dom.viewsMount.appendChild(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const desc of views) {
    const node = renderViewBlock(desc, handleHostAction);
    if (node) frag.appendChild(node);
  }
  dom.viewsMount.appendChild(frag);
}

// ---------------------------------------------------------------------------
// Console Output, Error Card & Mode Tabs
// ---------------------------------------------------------------------------

export function renderOutputLines(entries) {
  if (!dom.outputLines) return;
  dom.outputLines.textContent = "";
  if (!entries || entries.length === 0) {
    const empty = el("div", "empty-state");
    empty.appendChild(el("p", null, "Program finished with no text output."));
    dom.outputLines.appendChild(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const entry of entries) {
    const text = typeof entry === "string" ? entry : entry.text;
    const level = typeof entry === "object" && entry?.level ? entry.level : "print";
    const row = el("div", `output-line output-${level}`, text);
    frag.appendChild(row);
  }
  dom.outputLines.appendChild(frag);
}

export function renderErrorCard({ title, message, suggestion, isStepLimit = false }) {
  if (!dom.errorCardContainer) return;
  dom.errorCardContainer.textContent = "";
  const card = el("div", `error-card${isStepLimit ? " is-step-limit" : ""}`);
  card.setAttribute("role", "alert");
  card.appendChild(el("h3", "error-card-title", clampStr(title, 200)));
  card.appendChild(el("p", "error-card-msg", clampStr(message, 600)));
  if (suggestion) card.appendChild(el("p", "error-card-hint", clampStr(suggestion, 300)));
  dom.errorCardContainer.appendChild(card);
}

export function setResultMode(mode) {
  const safe = ["output", "canvas", "views", "all"].includes(mode) ? mode : "all";
  if (dom.resultBody) dom.resultBody.dataset.mode = safe;
  for (const btn of dom.resultModeBtns || []) {
    btn.setAttribute("aria-selected", String(btn.dataset.resultMode === safe));
  }
}

export function syncResultTabs() {
  const state = getState();
  const hasCanvas = state.lastCanvasCommands.length > 0 || state.hasTick;
  const hasViews = state.lastViews.length > 0;
  if (dom.canvasSection) dom.canvasSection.hidden = false;
  if (dom.viewsSection) dom.viewsSection.hidden = false;
  if (dom.canvasStopBtn) dom.canvasStopBtn.hidden = !tickRafId;
  if (dom.canvasRestartBtn) dom.canvasRestartBtn.hidden = !state.hasTick && !state.hasRun;
  if (dom.canvasStatusMeta) {
    dom.canvasStatusMeta.textContent = tickRafId ? "Running 60fps" : hasCanvas ? "320 × 240" : "320 × 240";
  }
  if (!hasCanvas && !hasViews && dom.resultBody?.dataset.mode === "canvas") {
    setResultMode("all");
  }
}

// ---------------------------------------------------------------------------
// Live Worker Session Lifecycle (onTick 60fps + onAction controls)
// ---------------------------------------------------------------------------

export function stopActiveSession() {
  if (tickRafId !== null) {
    cancelAnimationFrame(tickRafId);
    tickRafId = null;
  }
  if (activeSession) {
    try { activeSession.stop?.(); } catch {}
    try { activeSession.terminate?.(); } catch {}
    activeSession = null;
  }
  inputState.keysDown.clear();
  inputState.keysPressed.clear();
  if (dom.canvasStopBtn) dom.canvasStopBtn.hidden = true;
  if (dom.canvasStatusMeta) dom.canvasStatusMeta.textContent = "320 × 240";
}

function startTickLoop() {
  if (tickRafId !== null || !activeSession) return;
  lastTickTime = performance.now();
  if (dom.canvasStopBtn) dom.canvasStopBtn.hidden = false;
  if (dom.canvasRestartBtn) dom.canvasRestartBtn.hidden = false;
  if (dom.canvasStatusMeta) dom.canvasStatusMeta.textContent = "Running 60fps";

  let pending = false;
  const frame = async (now) => {
    if (!activeSession || tickRafId === null) return;
    const dt = Math.min(0.1, Math.max(0.001, (now - lastTickTime) / 1000));
    lastTickTime = now;

    if (!pending) {
      pending = true;
      const input = {
        keysDown: Array.from(inputState.keysDown),
        keysPressed: Array.from(inputState.keysPressed),
        pointer: { ...inputState.pointer },
      };
      inputState.keysPressed.clear();
      try {
        const res = await activeSession.tick(dt, input);
        if (res?.ok) {
          const cmds = validateCanvasCommands(res.canvasCommands);
          if (cmds.length && dom.canvas) applyCanvasCommands(dom.canvas, cmds);
          const audio = validateAudioCommands(res.audioCommands);
          if (audio.length) playAudioCommands(audio);
          if (Array.isArray(res.views) && res.views.length > 0) {
            const views = validateViews(res.views);
            if (views.length) {
              getState().lastViews = views;
              renderViews(views);
            }
          }
          if (Array.isArray(res.output) && res.output.length > 0) {
            const state = getState();
            const added = validateOutputLines(res.output, res.logs);
            state.lastOutput = [...state.lastOutput, ...added.map((l) => l.text)].slice(-MAX_OUTPUT_LINES);
            renderOutputLines(state.lastOutput);
          }
        } else if (res && !res.ok && res.error) {
          stopActiveSession();
          renderErrorCard({
            title: "Tick loop stopped",
            message: res.error.message || "Error inside onTick handler.",
            isStepLimit: res.error.kind === "step_limit",
          });
          setStatus("Loop stopped", "warn");
          return;
        }
      } catch {
        stopActiveSession();
        return;
      } finally {
        pending = false;
      }
    }

    if (tickRafId !== null && activeSession) {
      tickRafId = requestAnimationFrame(frame);
    }
  };

  tickRafId = requestAnimationFrame(frame);
}

async function handleHostAction(actionId) {
  if (!activeSession || !actionId) return;
  try {
    const res = await activeSession.action(actionId);
    if (!res) return;
    if (!res.ok) {
      renderErrorCard({
        title: `Action "${actionId}" failed`,
        message: res.error?.message || "Error inside onAction handler.",
        isStepLimit: res.error?.kind === "step_limit",
      });
      return;
    }
    const cmds = validateCanvasCommands(res.canvasCommands);
    if (cmds.length && dom.canvas) applyCanvasCommands(dom.canvas, cmds);
    const audio = validateAudioCommands(res.audioCommands);
    if (audio.length) playAudioCommands(audio);
    if (Array.isArray(res.views)) {
      const views = validateViews(res.views);
      if (views.length) {
        getState().lastViews = views;
        renderViews(views);
      }
    }
    const lines = validateOutputLines(res.output, res.logs);
    if (lines.length) {
      const state = getState();
      state.lastOutput = [...state.lastOutput, ...lines.map((l) => l.text)].slice(-MAX_OUTPUT_LINES);
      renderOutputLines(state.lastOutput);
    }
  } catch (err) {
    renderErrorCard({
      title: "Action failed",
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

// ---------------------------------------------------------------------------
// .lbx Trust Confirmation Banner
// ---------------------------------------------------------------------------

export function syncBundleTrustBanner() {
  if (!dom.trustBanner) return;
  const state = getState();
  const blocked = Boolean(state.bundle) && !state.bundleTrusted;
  dom.trustBanner.hidden = !blocked;
}

function handleTrustBundle() {
  const state = getState();
  state.bundleTrusted = true;
  syncBundleTrustBanner();
  refreshTestsSummary();
  setStatus("Bundle trusted", "ok");
  showToast("Language pack trusted. Running in isolated Web Worker…", "success");
  runCurrentProgram();
}

// ---------------------------------------------------------------------------
// Clear & Run
// ---------------------------------------------------------------------------

export function clearResults() {
  const state = getState();
  stopActiveSession();
  state.errorLine = null;
  state.hasRun = false;
  state.lastOutput = [];
  state.lastLogs = [];
  state.lastCanvasCommands = [];
  state.lastViews = [];
  state.hasTick = false;
  state.hasAction = false;
  if (dom.errorCardContainer) dom.errorCardContainer.textContent = "";
  if (dom.outputLines) {
    dom.outputLines.textContent = "";
    const empty = el("div", "empty-state");
    empty.appendChild(el("p", null, "Press Run to execute inside an isolated Web Worker"));
    dom.outputLines.appendChild(empty);
  }
  clearCanvasSurface();
  renderViews([]);
  syncResultTabs();
  updateEditorChrome();
}

export async function runCurrentProgram(explicitSource) {
  const state = getState();
  if (!state.bundle) {
    showToast("Open a .lbx bundle or create an Empty Skeleton first.", "warn");
    return;
  }
  if (!state.bundleTrusted) {
    syncBundleTrustBanner();
    setStatus("Trust required", "warn");
    showToast("Review and click Trust & Run before executing this .lbx pack.", "warn");
    return;
  }

  stopActiveSession();
  clearCanvasSurface();

  const source = typeof explicitSource === "string" ? explicitSource : getEditorValue();
  const session = createSandboxSession();
  activeSession = session;

  setStatus("Running…", "ready");
  const result = await session.run({
    compilerCode: state.bundle.compilerCode || "",
    runtimeCode: state.bundle.runtimeCode || "",
    source,
    debug: false,
  });

  if (result.code !== undefined) {
    state.lastCompiled = {
      ok: result.ok,
      code: result.code || "",
      tokens: result.tokens || [],
      ast: result.ast || [],
      lineMap: result.lineMap || {},
      error: result.error || null,
    };
    setGeneratedJsText(formatGeneratedJsWithLineMap(result.code || "", result.lineMap || {}));
  }

  const outputEntries = validateOutputLines(result.output, result.logs);
  const canvasCmds = validateCanvasCommands(result.canvasCommands);
  const audioCmds = validateAudioCommands(result.audioCommands);
  const views = validateViews(result.views);

  state.lastOutput = outputEntries.map((e) => e.text);
  state.lastLogs = Array.isArray(result.logs) ? result.logs : [];
  state.lastCanvasCommands = canvasCmds;
  state.lastViews = views;
  state.lastEnv = result.finalEnv || {};
  state.hasTick = Boolean(result.hasTick);
  state.hasAction = Boolean(result.hasAction);

  renderOutputLines(outputEntries);
  if (canvasCmds.length && dom.canvas) applyCanvasCommands(dom.canvas, canvasCmds);
  if (audioCmds.length) playAudioCommands(audioCmds);
  renderViews(views);

  if (!result.ok) {
    state.errorLine = result.error?.line || null;
    updateEditorChrome();
    const isStepLimit = result.error?.kind === "step_limit";
    renderErrorCard({
      title: isStepLimit
        ? `Loop guard triggered${result.error?.line ? ` (line ${result.error.line})` : ""}`
        : `Error${result.error?.line ? ` (line ${result.error.line})` : ""}`,
      message: result.error?.message || "Execution failed.",
      suggestion: isStepLimit
        ? "Check loops inside your program or runtime so they terminate within the step budget."
        : "Check your syntax or inspect lang/compiler.js and lang/runtime.js in Pro IDE.",
      isStepLimit,
    });
    setStatus(isStepLimit ? "Step limit hit" : "Error", isStepLimit ? "warn" : "error");
    stopActiveSession();
    syncResultTabs();
    hooks.onAfterRun(result);
    return;
  }

  state.errorLine = null;
  state.hasRun = true;
  if (dom.errorCardContainer) dom.errorCardContainer.textContent = "";
  updateEditorChrome();

  if (state.hasTick) {
    startTickLoop();
  } else if (!state.hasAction) {
    // No interactive callbacks registered: terminate worker cleanly
    session.terminate?.();
    if (activeSession === session) activeSession = null;
  }

  syncResultTabs();
  const msLabel = (result.durationMs || 0) < 1 ? "<1ms" : `${Math.round(result.durationMs)}ms`;
  setStatus(`Ran in ${msLabel}`, "ok");
  hooks.onAfterRun(result);
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

export function initOutputPanel(options = {}) {
  hooks = { ...hooks, ...options };

  dom.resultBody = document.getElementById("result-body");
  dom.resultModeBtns = Array.from(document.querySelectorAll("[data-result-mode]"));
  dom.errorCardContainer = document.getElementById("error-card-container");
  dom.outputLines = document.getElementById("output-lines");
  dom.canvasSection = document.getElementById("canvas-section");
  dom.canvas = document.getElementById("studio-canvas");
  dom.canvasStatusMeta = document.getElementById("canvas-status-meta");
  dom.canvasStopBtn = document.getElementById("canvas-stop-btn");
  dom.canvasRestartBtn = document.getElementById("canvas-restart-btn");
  dom.viewsSection = document.getElementById("views-section");
  dom.viewsMount = document.getElementById("views-mount");

  dom.trustBanner = document.getElementById("bundle-trust-banner");
  dom.trustBtn = document.getElementById("bundle-trust-btn");
  dom.inspectBtn = document.getElementById("bundle-inspect-btn");

  for (const btn of dom.resultModeBtns) {
    btn.addEventListener("click", () => setResultMode(btn.dataset.resultMode));
  }

  dom.trustBtn?.addEventListener("click", handleTrustBundle);
  dom.inspectBtn?.addEventListener("click", () => hooks.onInspectInProIde());
  dom.canvasStopBtn?.addEventListener("click", () => {
    stopActiveSession();
    setStatus("Stopped", "ready");
    syncResultTabs();
  });
  dom.canvasRestartBtn?.addEventListener("click", () => runCurrentProgram());

  // Bind keyboard & pointer events on canvas for interactive onTick games
  if (dom.canvas) {
    dom.canvas.addEventListener("keydown", (e) => {
      if (!activeSession || tickRafId === null) return;
      inputState.keysDown.add(e.key);
      inputState.keysPressed.add(e.key);
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) {
        e.preventDefault();
      }
    });
    dom.canvas.addEventListener("keyup", (e) => {
      inputState.keysDown.delete(e.key);
    });
    const updatePointer = (e) => {
      const r = dom.canvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      inputState.pointer.x = ((e.clientX - r.left) / r.width) * dom.canvas.width;
      inputState.pointer.y = ((e.clientY - r.top) / r.height) * dom.canvas.height;
    };
    dom.canvas.addEventListener("pointermove", updatePointer);
    dom.canvas.addEventListener("pointerdown", (e) => {
      updatePointer(e);
      inputState.pointer.down = true;
      dom.canvas.focus();
    });
    dom.canvas.addEventListener("pointerup", () => { inputState.pointer.down = false; });
    dom.canvas.addEventListener("pointerleave", () => { inputState.pointer.down = false; });
  }

  clearCanvasSurface();
  syncBundleTrustBanner();
}
