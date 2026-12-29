/**
 * langbuildX — Forge Agent Panel (Phase 1 Stub)
 * Zero hardcoded presets or IR references. Preserves the collapsible AI panel,
 * brain status pill, Engine Settings link, and local neural server discovery.
 * Shows an honest status notice until the Forge Agent wires up in the next phase.
 */

import {
  formatBrainLabel,
  saveActiveBrain,
  discoverLocalServers,
} from "../ai-router.js";
import {
  getState,
  emit,
  subscribe,
  setStatus,
  showToast,
} from "../state.js";
import { isAiEngineConfigured, openEngineDrawer } from "./engine-drawer.js";

const FORGE_NOTICE =
  "Forge Agent is coming soon. Create an Empty Skeleton in Pro IDE or import a .lbx language pack to get started.";

const dom = {};
let hooks = {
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
        "No local server (llama-server, Ollama, or LM Studio) is active yet. Open Engine Settings to start one.";
    } else {
      dom.aiEmptyTitle.textContent = "Connect a custom AI endpoint";
      dom.aiEmptyDesc.textContent =
        "Add a Server URL and Model ID in Engine Settings.";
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

export function resetAiUiOnReset() {
  if (dom.aiPreviewCard) dom.aiPreviewCard.hidden = true;
  if (dom.aiErrorCard) dom.aiErrorCard.hidden = true;
  if (dom.aiStepTracker) dom.aiStepTracker.hidden = true;
  if (dom.aiUndoBar) dom.aiUndoBar.hidden = true;
}

export function showForgeNotice(promptText = "") {
  const clean = String(promptText || "").trim();
  if (dom.aiPromptInput && clean) {
    dom.aiPromptInput.value = clean;
  }
  if (dom.aiErrorCard && dom.aiErrorMessage) {
    dom.aiErrorMessage.textContent = FORGE_NOTICE;
    if (dom.aiErrorDetailsWrap) dom.aiErrorDetailsWrap.hidden = true;
    dom.aiErrorCard.hidden = false;
  }
  setStatus("Forge Agent coming soon", "warn");
  showToast(FORGE_NOTICE, "info");
}

function submitAiPrompt(explicitPrompt) {
  const promptText = String(explicitPrompt ?? dom.aiPromptInput?.value ?? "").trim();
  if (!promptText) {
    dom.aiPromptInput?.focus();
    return;
  }
  getState().ai.lastPrompt = promptText;
  showForgeNotice(promptText);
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
  dom.aiPromptInput = document.getElementById("ai-prompt-input");
  dom.aiSubmitBtn = document.getElementById("ai-submit-btn");
  dom.aiStepTracker = document.getElementById("ai-step-tracker");
  dom.aiPreviewCard = document.getElementById("ai-preview-card");
  dom.aiErrorCard = document.getElementById("ai-error-card");
  dom.aiErrorMessage = document.getElementById("ai-error-message");
  dom.aiErrorDetailsWrap = document.getElementById("ai-error-details-wrap");
  dom.aiRetryBtn = document.getElementById("ai-retry-btn");
  dom.aiUndoBar = document.getElementById("ai-undo-bar");

  if (!dom.aiPanel || !dom.aiArchitectBtn) return;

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
    showToast("Switched to default mode.", "info");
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
  dom.aiRetryBtn?.addEventListener("click", () => submitAiPrompt());

  subscribe("engine-config-changed", syncAiConnectionState);
  subscribe("brain-changed", syncAiConnectionState);
  subscribe("local-servers-discovered", syncAiConnectionState);
  syncAiConnectionState();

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
