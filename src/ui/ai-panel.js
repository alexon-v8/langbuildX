/**
 * langbuildX — AI Architect Panel
 * Collapsible panel, empty state linking to Engine Settings, starter prompts,
 * Agent Step Tracker, Safe Apply Preview Card, Undo Last AI Change bar,
 * and AbortController cancellation.
 */

import { PRESETS, cloneIR } from "../ir-schema.js";
import {
  STARTER_PROMPTS,
  MAX_REPAIR_RETRIES,
  createUndoSnapshot,
} from "../ai-agent.js";
import {
  runWithActiveBrain,
  formatBrainLabel,
  saveActiveBrain,
  discoverLocalServers,
} from "../ai-router.js";
import {
  getState,
  el,
  emit,
  subscribe,
  pushUndoSnapshot,
  popUndoSnapshot,
  clearUndo,
  scheduleSave,
  setStatus,
  showToast,
} from "../state.js";
import { isAiEngineConfigured, openEngineDrawer } from "./engine-drawer.js";
import { getEditorValue, setEditorValue } from "./editor-panel.js";

const dom = {};
let hooks = {
  onAfterApply: () => {},
  onAfterUndo: () => {},
  onRun: () => {},
  onSwitchMobileOutput: () => {},
};

function isActiveBrainReady() {
  const state = getState();
  if (state.brain === "builtin") return true;
  if (state.brain === "local") return Boolean(state.localServer?.baseUrl || isAiEngineConfigured());
  return isAiEngineConfigured();
}

export function syncBrainPill() {
  if (!dom.aiBrainPill) return;
  const state = getState();
  const label = formatBrainLabel({
    brain: state.brain,
    localServer: state.localServer,
    engineConfig: state.engine,
  });
  dom.aiBrainPill.textContent = label;
  dom.aiBrainPill.dataset.brain = state.brain;
  dom.aiBrainPill.setAttribute("aria-label", `Active AI brain: ${label}. Click to switch.`);
}

export function syncLocalReadyBanner() {
  if (!dom.aiLocalReadyBanner) return;
  const state = getState();
  const first = state.discoveredLocalServers?.[0];
  const shouldShow = Boolean(first && state.brain === "builtin" && !state.ai.dismissedLocalBanner);
  dom.aiLocalReadyBanner.hidden = !shouldShow;
  if (shouldShow && dom.aiLocalReadyText) {
    const model = first.modelId || "Local Model";
    dom.aiLocalReadyText.textContent = `Local Neural AI Ready (${model}) — Switch to Neural?`;
  }
}

export function syncAiConnectionState() {
  syncBrainPill();
  syncLocalReadyBanner();
  if (!dom.aiEmptyState || !dom.aiConnectedState) return;
  const state = getState();
  const ready = isActiveBrainReady();
  dom.aiEmptyState.hidden = ready;
  dom.aiConnectedState.hidden = !ready;
  if (!ready && dom.aiEmptyTitle && dom.aiEmptyDesc) {
    if (state.brain === "local") {
      dom.aiEmptyTitle.textContent = "Start or detect a Local Neural AI server";
      dom.aiEmptyDesc.textContent =
        "No local server (llama-server, Ollama, or LM Studio) is active yet. Open Engine Settings to start one, or switch back to Built-In Auto-AI.";
    } else {
      dom.aiEmptyTitle.textContent = "Connect a custom AI endpoint";
      dom.aiEmptyDesc.textContent =
        "Add a Server URL and Model ID in Engine Settings, or switch back to Built-In Auto-AI for instant offline editing.";
    }
  }
}

export function setAiPanelOpen(open) {
  if (!dom.aiPanel || !dom.aiArchitectBtn) return;
  const state = getState();
  state.ai.open = Boolean(open);
  dom.aiPanel.dataset.open = String(state.ai.open);
  dom.aiPanel.inert = !state.ai.open;
  dom.aiArchitectBtn.setAttribute("aria-expanded", String(state.ai.open));

  if (state.ai.open) {
    syncAiConnectionState();
    if (window.matchMedia && window.matchMedia("(max-width: 960px)").matches) {
      hooks.onSwitchMobileOutput();
    }
    if (isActiveBrainReady() && dom.aiPromptInput && !dom.aiPromptInput.disabled) {
      requestAnimationFrame(() => dom.aiPromptInput.focus());
    }
  }
}

export function toggleAiPanel() {
  setAiPanelOpen(!getState().ai.open);
}

function setAiRunningUI(running) {
  const state = getState();
  state.ai.running = Boolean(running);
  if (dom.aiSubmitBtn) dom.aiSubmitBtn.disabled = state.ai.running;
  if (dom.aiPromptInput) dom.aiPromptInput.disabled = state.ai.running;
  if (dom.aiCancelBtn) dom.aiCancelBtn.hidden = !state.ai.running;
}

function resetAiStepTracker() {
  if (!dom.aiStepTracker) return;
  dom.aiStepTracker.hidden = true;
  for (const pill of dom.aiStepPills) {
    delete pill.dataset.state;
  }
  if (dom.aiRetryPill) {
    dom.aiRetryPill.hidden = true;
    dom.aiRetryPill.textContent = `Fixing issue (1/${MAX_REPAIR_RETRIES})`;
  }
}

function updateAiStepTracker(step) {
  if (!dom.aiStepTracker || !step) return;
  dom.aiStepTracker.hidden = false;

  const order = ["drafting", "validating", "testing", "ready"];
  const { stage, attempt = 1, maxRetries = MAX_REPAIR_RETRIES } = step;

  let activeIdx = order.indexOf(stage);
  if (stage === "repairing") {
    activeIdx = 0;
    if (dom.aiRetryPill) {
      const retryNo = Math.max(1, Math.min(maxRetries, attempt - 1));
      dom.aiRetryPill.hidden = false;
      dom.aiRetryPill.textContent = `Fixing issue (${retryNo}/${maxRetries})`;
    }
  } else if (stage === "ready") {
    activeIdx = order.length;
    if (dom.aiRetryPill) dom.aiRetryPill.hidden = true;
  } else if (stage === "failed") {
    activeIdx = -1;
  }

  dom.aiStepPills.forEach((pill) => {
    const idx = order.indexOf(pill.dataset.step);
    if (stage === "ready") {
      pill.dataset.state = "done";
    } else if (activeIdx >= 0 && idx < activeIdx) {
      pill.dataset.state = "done";
    } else if (activeIdx >= 0 && idx === activeIdx) {
      pill.dataset.state = "active";
    } else {
      delete pill.dataset.state;
    }
  });
}

function hideAiPreview() {
  getState().ai.pendingProposal = null;
  if (dom.aiPreviewCard) dom.aiPreviewCard.hidden = true;
}

function hideAiError() {
  if (dom.aiErrorCard) dom.aiErrorCard.hidden = true;
  if (dom.aiErrorDetailsWrap) {
    dom.aiErrorDetailsWrap.open = false;
    dom.aiErrorDetailsWrap.hidden = true;
  }
  if (dom.aiErrorDetails) dom.aiErrorDetails.textContent = "";
}

function showAiError(message, details = "") {
  hideAiPreview();
  if (!dom.aiErrorCard) return;
  dom.aiErrorMessage.textContent = message || "Something went wrong while updating the language.";
  const cleanDetails = String(details || "").trim();
  if (cleanDetails && dom.aiErrorDetailsWrap && dom.aiErrorDetails) {
    dom.aiErrorDetails.textContent = cleanDetails;
    dom.aiErrorDetailsWrap.hidden = false;
    dom.aiErrorDetailsWrap.open = false;
  } else if (dom.aiErrorDetailsWrap) {
    dom.aiErrorDetailsWrap.hidden = true;
  }
  dom.aiErrorCard.hidden = false;
}

function appendDiffRow(container, kind, badgeText, text) {
  const row = el("div", "ai-diff-row");
  const badge = el("span", "ai-diff-badge", badgeText);
  badge.dataset.kind = kind;
  const label = el("span", "ai-diff-text", text);
  row.append(badge, label);
  container.appendChild(row);
}

function showAiPreview(result) {
  hideAiError();
  getState().ai.pendingProposal = result;
  if (!dom.aiPreviewCard) return;

  dom.aiPreviewExplanation.textContent = result.explanation || "Language rules updated.";

  const passed = result.testResults?.passed ?? 0;
  const total = result.testResults?.total ?? 0;
  dom.aiPreviewTestsBadge.textContent = `Tests: ${passed}/${total} passed`;
  dom.aiPreviewTestsBadge.dataset.ok = String(passed === total);

  dom.aiPreviewDiff.innerHTML = "";
  const diff = result.diff || { added: [], updated: [], removed: [], metaChanged: [] };
  let count = 0;

  for (const item of diff.added || []) {
    appendDiffRow(dom.aiPreviewDiff, "added", "+ Added", `${item.action}: ${item.pattern}`);
    count += 1;
  }
  for (const item of diff.updated || []) {
    const text =
      item.prevPattern && item.prevPattern !== item.pattern
        ? `${item.action}: ${item.prevPattern} → ${item.pattern}`
        : `${item.action}: ${item.pattern}`;
    appendDiffRow(dom.aiPreviewDiff, "updated", "~ Updated", text);
    count += 1;
  }
  for (const item of diff.removed || []) {
    appendDiffRow(dom.aiPreviewDiff, "removed", "- Removed", `${item.action}: ${item.pattern}`);
    count += 1;
  }
  for (const entry of diff.metaChanged || []) {
    appendDiffRow(dom.aiPreviewDiff, "meta", "Meta", entry);
    count += 1;
  }

  if (count === 0) {
    appendDiffRow(
      dom.aiPreviewDiff,
      "meta",
      "Info",
      "Sample program or metadata updated (no rule pattern changes)."
    );
  }

  dom.aiPreviewCard.hidden = false;
}

function applyAiProposal() {
  const state = getState();
  const proposal = state.ai.pendingProposal;
  if (!proposal || !proposal.updatedIR) return;

  pushUndoSnapshot(createUndoSnapshot(state.activeIR, getEditorValue(), state.presetId));

  state.activeIR = cloneIR(proposal.updatedIR);
  state.errorLine = null;
  state.macroFormOpen = false;

  if (typeof proposal.sampleProgram === "string") {
    setEditorValue(proposal.sampleProgram);
  }

  hideAiPreview();
  hideAiError();
  hooks.onAfterApply();
  hooks.onRun();
  scheduleSave();

  if (dom.aiUndoBar) dom.aiUndoBar.hidden = false;
  setStatus("AI changes applied", "ok");
}

function undoLastAiChange() {
  const state = getState();
  const snap = popUndoSnapshot();
  if (!snap || !snap.ir) return;

  state.activeIR = cloneIR(snap.ir);
  state.presetId =
    snap.presetId && (PRESETS[snap.presetId] || snap.presetId === "scratch")
      ? snap.presetId
      : "scratch";
  state.errorLine = null;
  state.macroFormOpen = false;

  setEditorValue(snap.code ?? "");
  hooks.onAfterUndo();
  hooks.onRun();
  scheduleSave();

  if (dom.aiUndoBar) dom.aiUndoBar.hidden = !state.ai.undoSnapshot;
  setStatus("Undid AI change", "ready");
}

export function resetAiUiOnReset() {
  clearUndo();
  hideAiPreview();
  hideAiError();
  resetAiStepTracker();
  if (dom.aiUndoBar) dom.aiUndoBar.hidden = true;
}

async function submitAiPrompt(explicitPrompt) {
  const state = getState();
  if (state.ai.running) return;
  const promptText = String(explicitPrompt ?? dom.aiPromptInput?.value ?? "").trim();
  if (!promptText) {
    dom.aiPromptInput?.focus();
    return;
  }

  if (!isActiveBrainReady()) {
    syncAiConnectionState();
    return;
  }

  state.ai.lastPrompt = promptText;
  hideAiPreview();
  hideAiError();
  resetAiStepTracker();

  const controller = new AbortController();
  state.ai.abortController = controller;
  setAiRunningUI(true);
  setStatus(state.brain === "builtin" ? "Auto-AI synthesizing…" : "AI drafting…", "ready");

  try {
    const result = await runWithActiveBrain({
      brain: state.brain,
      prompt: promptText,
      currentIR: state.activeIR,
      engineConfig: {
        baseUrl: state.engine.baseUrl,
        apiKey: state.engine.apiKey,
        modelId: state.engine.modelId,
      },
      localServer: state.localServer,
      signal: controller.signal,
      onStep: updateAiStepTracker,
    });

    if (controller.signal.aborted || result.aborted) {
      resetAiStepTracker();
      setStatus("AI cancelled", "ready");
      return;
    }

    if (result.ok) {
      showAiPreview(result);
      setStatus("AI proposal ready", "ok");
    } else {
      showAiError(result.error, result.lastDetails);
      setStatus("AI needs another try", "warn");
    }
  } catch (err) {
    if (controller.signal.aborted || (err && err.name === "AbortError")) {
      resetAiStepTracker();
      setStatus("AI cancelled", "ready");
      return;
    }
    showAiError(
      "Could not complete the request to the AI Engine.",
      err instanceof Error ? err.message : String(err)
    );
    setStatus("AI request failed", "error");
  } finally {
    if (state.ai.abortController === controller) {
      state.ai.abortController = null;
    }
    setAiRunningUI(false);
  }
}

export function initAiPanel(options = {}) {
  hooks = { ...hooks, ...options };

  dom.aiArchitectBtn = document.getElementById("ai-architect-btn");
  dom.aiPanel = document.getElementById("ai-architect-panel");
  dom.aiPanelCloseBtn = document.getElementById("ai-panel-close-btn");
  dom.aiBrainPill = document.getElementById("ai-brain-pill");
  dom.aiLocalReadyBanner = document.getElementById("ai-local-ready-banner");
  dom.aiLocalReadyText = document.getElementById("ai-local-ready-text");
  dom.aiSwitchLocalBtn = document.getElementById("ai-switch-local-btn");
  dom.aiLocalBannerDismiss = document.getElementById("ai-local-banner-dismiss");
  dom.aiEmptyState = document.getElementById("ai-empty-state");
  dom.aiEmptyTitle = document.getElementById("ai-empty-title");
  dom.aiEmptyDesc = document.getElementById("ai-empty-desc");
  dom.aiConnectEngineBtn = document.getElementById("ai-connect-engine-btn");
  dom.aiUseBuiltinBtn = document.getElementById("ai-use-builtin-btn");
  dom.aiConnectedState = document.getElementById("ai-connected-state");
  dom.aiStarterChips = document.getElementById("ai-starter-chips");
  dom.aiPromptInput = document.getElementById("ai-prompt-input");
  dom.aiSubmitBtn = document.getElementById("ai-submit-btn");
  dom.aiCancelBtn = document.getElementById("ai-cancel-btn");
  dom.aiStepTracker = document.getElementById("ai-step-tracker");
  dom.aiStepPills = Array.from(document.querySelectorAll(".ai-step-pill"));
  dom.aiRetryPill = document.getElementById("ai-retry-pill");
  dom.aiPreviewCard = document.getElementById("ai-preview-card");
  dom.aiPreviewTestsBadge = document.getElementById("ai-preview-tests-badge");
  dom.aiPreviewExplanation = document.getElementById("ai-preview-explanation");
  dom.aiPreviewDiff = document.getElementById("ai-preview-diff");
  dom.aiApplyBtn = document.getElementById("ai-apply-btn");
  dom.aiDiscardBtn = document.getElementById("ai-discard-btn");
  dom.aiErrorCard = document.getElementById("ai-error-card");
  dom.aiErrorMessage = document.getElementById("ai-error-message");
  dom.aiRetryBtn = document.getElementById("ai-retry-btn");
  dom.aiErrorDetailsWrap = document.getElementById("ai-error-details-wrap");
  dom.aiErrorDetails = document.getElementById("ai-error-details");
  dom.aiUndoBar = document.getElementById("ai-undo-bar");
  dom.aiUndoBtn = document.getElementById("ai-undo-btn");
  dom.aiUndoDismissBtn = document.getElementById("ai-undo-dismiss-btn");

  if (!dom.aiPanel || !dom.aiArchitectBtn) return;

  if (dom.aiStarterChips) {
    dom.aiStarterChips.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (const text of STARTER_PROMPTS) {
      const chip = el("button", "ai-starter-chip", text);
      chip.type = "button";
      chip.addEventListener("click", () => {
        if (dom.aiPromptInput) {
          dom.aiPromptInput.value = text;
          dom.aiPromptInput.focus();
        }
      });
      frag.appendChild(chip);
    }
    dom.aiStarterChips.appendChild(frag);
  }

  dom.aiArchitectBtn.addEventListener("click", toggleAiPanel);
  dom.aiPanelCloseBtn?.addEventListener("click", () => {
    setAiPanelOpen(false);
    dom.aiArchitectBtn.focus();
  });

  dom.aiBrainPill?.addEventListener("click", openEngineDrawer);
  dom.aiConnectEngineBtn?.addEventListener("click", openEngineDrawer);
  dom.aiUseBuiltinBtn?.addEventListener("click", () => {
    const state = getState();
    state.brain = "builtin";
    saveActiveBrain("builtin");
    emit("brain-changed", "builtin");
    syncAiConnectionState();
    showToast("Switched to Built-In Auto-AI (Offline).", "info");
  });

  dom.aiSwitchLocalBtn?.addEventListener("click", () => {
    const state = getState();
    const first = state.discoveredLocalServers?.[0];
    if (!first) return;
    state.localServer = first;
    state.brain = "local";
    saveActiveBrain("local");
    emit("brain-changed", "local");
    syncAiConnectionState();
    showToast(`Switched to Local Neural AI (${first.modelId || first.baseUrl}).`, "success");
  });

  dom.aiLocalBannerDismiss?.addEventListener("click", () => {
    getState().ai.dismissedLocalBanner = true;
    syncLocalReadyBanner();
  });

  dom.aiSubmitBtn?.addEventListener("click", () => submitAiPrompt());
  dom.aiPromptInput?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      submitAiPrompt();
    }
  });

  dom.aiCancelBtn?.addEventListener("click", () => {
    getState().ai.abortController?.abort();
  });

  dom.aiApplyBtn?.addEventListener("click", applyAiProposal);
  dom.aiDiscardBtn?.addEventListener("click", () => {
    hideAiPreview();
    resetAiStepTracker();
    setStatus("Proposal discarded", "ready");
  });

  dom.aiRetryBtn?.addEventListener("click", () => {
    const state = getState();
    submitAiPrompt(state.ai.lastPrompt || dom.aiPromptInput?.value || "");
  });

  dom.aiUndoBtn?.addEventListener("click", undoLastAiChange);
  dom.aiUndoDismissBtn?.addEventListener("click", () => {
    if (dom.aiUndoBar) dom.aiUndoBar.hidden = true;
    clearUndo();
  });

  subscribe("engine-config-changed", syncAiConnectionState);
  subscribe("brain-changed", syncAiConnectionState);
  subscribe("local-servers-discovered", syncAiConnectionState);
  subscribe("undo", (snap) => {
    if (dom.aiUndoBar) dom.aiUndoBar.hidden = !snap;
  });
  syncAiConnectionState();

  // Non-blocking startup local neural server auto-discovery
  setTimeout(() => {
    discoverLocalServers({ timeoutMs: 900 })
      .then((servers) => {
        if (!Array.isArray(servers)) return;
        const state = getState();
        state.discoveredLocalServers = servers;
        if (servers.length > 0 && !state.localServer) {
          state.localServer = servers[0];
        }
        emit("local-servers-discovered", servers);
      })
      .catch(() => {});
  }, 400);
}
