/**
 * langbuildX — Output & Canvas Panel
 * Segmented Output | Canvas | Both toggle, async Web Worker execution via
 * runInSandboxAsync(), friendly error/loop-guard cards, 2D canvas rendering,
 * and Phase 6 JS-macro trust confirmation banner (#js-macro-trust-banner).
 */

import { validateIR } from "../ir-schema.js";
import { compile } from "../compiler.js";
import { hasJsMacros } from "../storage.js";
import { runInSandboxAsync, renderCanvasCommands } from "../sandbox.js";
import {
  getState,
  el,
  emit,
  scheduleSave,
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

const dom = {};
let onStripJsMacrosHandler = () => {};

export function setResultMode(mode) {
  if (dom.resultBody) dom.resultBody.dataset.mode = mode;
  for (const btn of dom.resultModeBtns || []) {
    btn.setAttribute("aria-selected", String(btn.dataset.resultMode === mode));
  }
}

export function renderErrorCard({ title, message, suggestion, isStepLimit = false }) {
  if (!dom.errorCardContainer) return;
  dom.errorCardContainer.innerHTML = "";
  const card = el("div", `error-card${isStepLimit ? " is-step-limit" : ""}`);
  card.setAttribute("role", "alert");
  card.appendChild(el("h3", "error-card-title", title));
  card.appendChild(el("p", "error-card-msg", message));
  if (suggestion) {
    card.appendChild(el("p", "error-card-hint", suggestion));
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
  for (const line of lines) {
    frag.appendChild(el("div", "output-line", line));
  }
  dom.outputLines.appendChild(frag);
}

export function clearResults() {
  const state = getState();
  state.errorLine = null;
  state.hasRun = false;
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
    });
    setStatus(`Check line ${compiled.error.line}`, "error");
    return;
  }

  const result = await runInSandboxAsync(compiled.code);
  if (dom.canvas) renderCanvasCommands(dom.canvas, result.commands);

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

  if (result.commands.length > 0 && dom.resultBody.dataset.mode === "output") {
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

  dom.jsMacroTrustBanner = document.getElementById("js-macro-trust-banner");
  dom.jsMacroTrustDesc = document.getElementById("js-macro-trust-desc");
  dom.jsMacroTrustList = document.getElementById("js-macro-trust-list");
  dom.jsMacroTrustBtn = document.getElementById("js-macro-trust-btn");
  dom.jsMacroStripBtn = document.getElementById("js-macro-strip-btn");

  for (const btn of dom.resultModeBtns) {
    btn.addEventListener("click", () => setResultMode(btn.dataset.resultMode));
  }

  dom.jsMacroTrustBtn?.addEventListener("click", handleTrustJsMacros);
  dom.jsMacroStripBtn?.addEventListener("click", handleStripJsMacros);
}
