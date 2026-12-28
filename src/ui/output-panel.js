/**
 * langbuildX — Adaptive Output & Capability Runtimes Panel (Phase 7)
 * Dynamically shows/hides Output | Canvas | Both | Play Story | Data & Chart |
 * Audio Player | Event Simulator tabs based on ir.capabilities & artifacts.
 * Mounts zero-dependency runtimes from src/runtimes/*, cleanly destroys/stops
 * prior instances (especially audio), and preserves #js-macro-trust-banner.
 */

import { validateIR } from "../ir-schema.js";
import { compile } from "../compiler.js";
import { hasJsMacros } from "../storage.js";
import { runInSandboxAsync } from "../sandbox.js";
import { suggestAutoFix } from "../ai-builtin.js";
import { createUndoSnapshot } from "../ai-agent.js";
import { renderCanvasCommands } from "../runtimes/canvas-runtime.js";
import { mountStoryRuntime } from "../runtimes/story-runtime.js";
import { mountDataRuntime } from "../runtimes/data-runtime.js";
import { mountAudioRuntime } from "../runtimes/audio-runtime.js";
import { mountRulesRuntime } from "../runtimes/rules-runtime.js";
import {
  getState,
  el,
  emit,
  subscribe,
  pushUndoSnapshot,
  scheduleSave,
  setStatus,
  showToast,
} from "../state.js";
import {
  getEditorValue,
  setEditorValue,
  updateEditorChrome,
  formatGeneratedJsWithLineMap,
  setGeneratedJsText,
  refreshTestsSummary,
} from "./editor-panel.js";

const dom = {};
let onStripJsMacrosHandler = () => {};
const mountedRuntimes = { story: null, data: null, audio: null, rules: null };

function destroyRuntime(key) {
  const inst = mountedRuntimes[key];
  if (!inst) return;
  try {
    if (typeof inst.stop === "function") inst.stop();
  } catch {}
  try {
    if (typeof inst.destroy === "function") inst.destroy();
  } catch {}
  mountedRuntimes[key] = null;
}

export function destroyAllRuntimes() {
  destroyRuntime("audio");
  destroyRuntime("story");
  destroyRuntime("data");
  destroyRuntime("rules");
}

export function syncResultTabs(ir = getState().activeIR, artifacts = getState().lastArtifacts) {
  const caps = new Set(Array.isArray(ir?.capabilities) ? ir.capabilities : ["logic"]);
  const hasCanvas = caps.has("canvas") || (artifacts?.canvas?.length > 0);
  const hasStory = caps.has("story") || Boolean(artifacts?.story?.scenes?.length);
  const hasData = caps.has("data") || Boolean(artifacts?.data?.tables?.length || artifacts?.data?.charts?.length);
  const hasAudio = caps.has("music") || Boolean(artifacts?.audio?.events?.length);
  const hasRules = caps.has("rules") || Boolean(artifacts?.rules?.states && Object.keys(artifacts.rules.states).length);

  const visibility = {
    output: true,
    canvas: hasCanvas,
    both: hasCanvas,
    story: hasStory,
    data: hasData,
    audio: hasAudio,
    rules: hasRules,
  };

  for (const btn of dom.resultModeBtns || []) {
    const mode = btn.dataset.resultMode;
    btn.hidden = !visibility[mode];
  }

  const current = dom.resultBody?.dataset.mode || "output";
  if (!visibility[current]) {
    const fallback = hasStory ? "story" : hasData ? "data" : hasAudio ? "audio" : hasRules ? "rules" : "output";
    setResultMode(fallback);
  }
}

export function setResultMode(mode) {
  if (dom.resultBody) dom.resultBody.dataset.mode = mode;
  for (const btn of dom.resultModeBtns || []) {
    btn.setAttribute("aria-selected", String(btn.dataset.resultMode === mode));
  }
}

export function renderErrorCard({ title, message, suggestion, isStepLimit = false, autoFix = null }) {
  if (!dom.errorCardContainer) return;
  dom.errorCardContainer.innerHTML = "";
  const card = el("div", `error-card${isStepLimit ? " is-step-limit" : ""}`);
  card.setAttribute("role", "alert");
  card.appendChild(el("h3", "error-card-title", title));
  card.appendChild(el("p", "error-card-msg", message));
  if (suggestion) card.appendChild(el("p", "error-card-hint", suggestion));

  if (autoFix) {
    const actions = el("div", "error-card-actions");
    const fixBtn = el("button", "error-autofix-btn", "⚡ Fix with Auto-AI");
    fixBtn.type = "button";
    fixBtn.addEventListener("click", () => {
      fixBtn.disabled = true;
      try {
        const res = suggestAutoFix({
          source: autoFix.source,
          error: autoFix.error,
          ir: autoFix.ir,
        });
        if (res?.ok && typeof res.fixedSource === "string") {
          const state = getState();
          pushUndoSnapshot(createUndoSnapshot(state.activeIR, autoFix.source, state.presetId));
          setEditorValue(res.fixedSource);
          scheduleSave();
          showToast(res.explanation || "Fixed line with Auto-AI.", "success");
          runCurrentProgram();
        } else {
          showToast(res?.error || "No safe automatic fix found for this error. Check the line hint above.", "info");
          fixBtn.disabled = false;
        }
      } catch {
        showToast("Couldn't compute an automatic fix right now.", "info");
        fixBtn.disabled = false;
      }
    });
    actions.appendChild(fixBtn);
    card.appendChild(actions);
  }

  dom.errorCardContainer.appendChild(card);
}

export function renderOutputLines(lines) {
  if (!dom.outputLines) return;
  dom.outputLines.innerHTML = "";
  if (!lines || lines.length === 0) {
    const empty = el("div", "empty-state");
    empty.appendChild(el("p", null, "Program finished with no text output."));
    dom.outputLines.appendChild(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const line of lines) frag.appendChild(el("div", "output-line", line));
  dom.outputLines.appendChild(frag);
}

function mountArtifacts(artifacts) {
  destroyAllRuntimes();
  if (dom.storyMount) {
    dom.storyMount.innerHTML = "";
    mountedRuntimes.story = mountStoryRuntime(dom.storyMount, artifacts?.story || { scenes: [] });
  }
  if (dom.dataMount) {
    dom.dataMount.innerHTML = "";
    mountedRuntimes.data = mountDataRuntime(dom.dataMount, artifacts?.data || { tables: [], charts: [], aggregates: [] });
  }
  if (dom.audioMount) {
    dom.audioMount.innerHTML = "";
    mountedRuntimes.audio = mountAudioRuntime(dom.audioMount, artifacts?.audio || { tempo: 120, events: [] });
  }
  if (dom.rulesMount) {
    dom.rulesMount.innerHTML = "";
    mountedRuntimes.rules = mountRulesRuntime(dom.rulesMount, artifacts?.rules || { states: {}, triggers: [], history: [] });
  }
}

export function clearResults() {
  const state = getState();
  destroyAllRuntimes();
  state.errorLine = null;
  state.hasRun = false;
  state.lastArtifacts = null;
  if (dom.errorCardContainer) dom.errorCardContainer.innerHTML = "";
  if (dom.outputLines) {
    dom.outputLines.innerHTML = `
      <div class="empty-state">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9"/>
          <path d="M10 8.5l5 3.5-5 3.5v-7z"/>
        </svg>
        <p>Press <strong>Run</strong> to see your language come alive</p>
      </div>
    `;
  }
  if (dom.canvas) renderCanvasCommands(dom.canvas, []);
  mountArtifacts(null);
  syncResultTabs(state.activeIR, null);
  updateEditorChrome();
}

export function areJsMacrosBlocked() {
  const state = getState();
  return Array.isArray(state.untrustedJsMacros) && state.untrustedJsMacros.length > 0 && !state.hasTrustedJsMacros;
}

export function syncJsMacroTrustBanner() {
  if (!dom.jsMacroTrustBanner) return;
  const state = getState();
  const blocked = areJsMacrosBlocked();
  dom.jsMacroTrustBanner.hidden = !blocked;
  if (!blocked) return;

  const list = state.untrustedJsMacros || [];
  if (dom.jsMacroTrustDesc) {
    const countLabel = `${list.length} JS macro${list.length === 1 ? "" : "s"}`;
    dom.jsMacroTrustDesc.textContent =
      `Found ${countLabel} with expandMode: "js". Execution is paused until you click Trust & Enable or Strip JS Macros.`;
  }
  if (dom.jsMacroTrustList) {
    dom.jsMacroTrustList.innerHTML = "";
    for (const rule of list) {
      dom.jsMacroTrustList.appendChild(
        el("div", "js-macro-trust-item", `${rule.pattern || "(unnamed)"} → ${rule.template || "(js)"}`)
      );
    }
  }
}

export function evaluateJsMacroTrust(ir) {
  const state = getState();
  const jsRules = hasJsMacros(ir);
  state.untrustedJsMacros = jsRules;
  state.hasTrustedJsMacros = false;
  syncJsMacroTrustBanner();
  return jsRules;
}

function handleTrustJsMacros() {
  const state = getState();
  state.hasTrustedJsMacros = true;
  syncJsMacroTrustBanner();
  refreshTestsSummary();
  setStatus("JS macros enabled", "ok");
  showToast("JS macros trusted for this session. You can now press Run.", "success");
  emit("js-macros-resolved", { action: "trusted" });
}

function handleStripJsMacros() {
  const state = getState();
  state.activeIR.rules = (state.activeIR.rules || []).filter(
    (r) => !(r.action === "MACRO" && r.expandMode === "js")
  );
  state.untrustedJsMacros = [];
  state.hasTrustedJsMacros = false;
  syncJsMacroTrustBanner();
  onStripJsMacrosHandler();
  refreshTestsSummary();
  scheduleSave();
  setStatus("JS macros stripped", "ready");
  showToast("Removed JS macros from the current language pack.", "info");
  emit("js-macros-resolved", { action: "stripped" });
}

export async function runCurrentProgram() {
  const state = getState();
  if (areJsMacrosBlocked()) {
    syncJsMacroTrustBanner();
    setStatus("Trust required", "warn");
    showToast("Review JS macros above before running this language pack.", "warn");
    return;
  }

  const irCheck = validateIR(state.activeIR);
  if (!irCheck.valid) {
    renderErrorCard({
      title: "Language IR issue",
      message: irCheck.errors[0],
      suggestion: "Check the highlighted rule cards or select a starter preset to reset.",
    });
    setStatus("IR invalid", "error");
    return;
  }

  const source = getEditorValue();
  const compiled = compile(source, state.activeIR);
  state.lastCompiled = compiled;
  setGeneratedJsText(formatGeneratedJsWithLineMap(compiled.code, compiled.lineMap));

  if (!compiled.ok) {
    state.errorLine = compiled.error.line;
    updateEditorChrome();
    if (dom.outputLines) dom.outputLines.innerHTML = "";
    renderErrorCard({
      title: `Check line ${compiled.error.line}`,
      message: compiled.error.message,
      suggestion: compiled.error.suggestion,
      autoFix: { source, error: compiled.error, ir: state.activeIR },
    });
    setStatus(`Check line ${compiled.error.line}`, "error");
    return;
  }

  destroyAllRuntimes();
  const result = await runInSandboxAsync(compiled.code);
  const artifacts = result.artifacts || { canvas: result.commands || [] };
  state.lastArtifacts = artifacts;

  const canvasCmds = result.commands || artifacts.canvas || [];
  if (dom.canvas) renderCanvasCommands(dom.canvas, canvasCmds);
  mountArtifacts(artifacts);
  syncResultTabs(state.activeIR, artifacts);

  if (!result.ok) {
    state.errorLine = result.error.line;
    updateEditorChrome();
    renderOutputLines(result.output);
    const isStepLimit = result.error.kind === "step_limit";
    renderErrorCard({
      title: isStepLimit
        ? `Loop guard triggered (line ${result.error.line})`
        : `Runtime issue (line ${result.error.line})`,
      message: result.error.message,
      suggestion: isStepLimit
        ? "Make sure your loop variable moves toward stopping the condition."
        : "Check variable names, numbers, and spelling on that line.",
      isStepLimit,
    });
    setStatus(
      isStepLimit ? `Stopped line ${result.error.line}` : `Check line ${result.error.line}`,
      isStepLimit ? "warn" : "error"
    );
    return;
  }

  state.errorLine = null;
  state.hasRun = true;
  if (dom.errorCardContainer) dom.errorCardContainer.innerHTML = "";
  updateEditorChrome();
  renderOutputLines(result.output);

  if (canvasCmds.length > 0 && dom.resultBody?.dataset.mode === "output") {
    setResultMode("both");
  }

  const msLabel = result.durationMs < 1 ? "<1ms" : `${result.durationMs}ms`;
  setStatus(`Ran in ${msLabel}`, "ok");
}

export function initOutputPanel({ onStripJsMacros } = {}) {
  if (typeof onStripJsMacros === "function") onStripJsMacrosHandler = onStripJsMacros;

  dom.resultBody = document.getElementById("result-body");
  dom.resultModeBtns = Array.from(document.querySelectorAll("[data-result-mode]"));
  dom.errorCardContainer = document.getElementById("error-card-container");
  dom.outputLines = document.getElementById("output-lines");
  dom.canvas = document.getElementById("studio-canvas");
  dom.storyMount = document.getElementById("story-runtime-mount");
  dom.dataMount = document.getElementById("data-runtime-mount");
  dom.audioMount = document.getElementById("audio-runtime-mount");
  dom.rulesMount = document.getElementById("rules-runtime-mount");

  dom.jsMacroTrustBanner = document.getElementById("js-macro-trust-banner");
  dom.jsMacroTrustDesc = document.getElementById("js-macro-trust-desc");
  dom.jsMacroTrustList = document.getElementById("js-macro-trust-list");
  dom.jsMacroTrustBtn = document.getElementById("js-macro-trust-btn");
  dom.jsMacroStripBtn = document.getElementById("js-macro-strip-btn");

  for (const btn of dom.resultModeBtns) {
    btn.addEventListener("click", () => setResultMode(btn.dataset.resultMode));
  }

  subscribe("capabilities-changed", () => syncResultTabs());
  dom.jsMacroTrustBtn?.addEventListener("click", handleTrustJsMacros);
  dom.jsMacroStripBtn?.addEventListener("click", handleStripJsMacros);
}
