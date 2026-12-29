/**
 * langbuildX — Forge Agent / AI Architect Panel
 * Zero hardcoded presets or IR references. Shows the live auto-switching Brain Pill,
 * 1-click Puter sign-in or Offline Gemma 4 E2B download prompt card when unconfigured,
 * and clean offline guidance when no cached model is available.
 * NOTE: Never runs localhost probes on boot.
 */

import {
  formatBrainLabel,
  resolveActiveProvider,
  saveActiveBrain,
} from "../ai-router.js";
import {
  getState,
  emit,
  subscribe,
  setStatus,
  showToast,
} from "../state.js";
import {
  getResolvedBrainContext,
  isAiEngineConfigured,
  openEngineDrawer,
  handlePuterSignInDirect,
  syncTopbarEnginePill,
} from "./engine-drawer.js";

const FORGE_NOTICE =
  "Forge Agent builder loop is wired to the active AI engine in the next phase. Your active provider is ready to test inside Engine Settings.";

const dom = {};
let hooks = {
  onSwitchMobileOutput: () => {},
};

function isActiveBrainReady() {
  const ctx = getResolvedBrainContext();
  const provider = resolveActiveProvider(ctx);
  if (provider === "puter") return Boolean(ctx.isOnline && ctx.puterSignedIn);
  if (provider === "gemma-offline") return Boolean(ctx.gemmaReady);
  if (provider === "local") return Boolean(ctx.localServer?.baseUrl || isAiEngineConfigured());
  if (provider === "custom") return isAiEngineConfigured();
  return false;
}

export function syncBrainPill() {
  if (!dom.aiBrainPill) return;
  const ctx = getResolvedBrainContext();
  const provider = resolveActiveProvider(ctx);
  const label = formatBrainLabel(ctx);
  dom.aiBrainPill.textContent = label;
  dom.aiBrainPill.dataset.brain = provider;
  dom.aiBrainPill.setAttribute("aria-label", `Active AI brain: ${label}. Click to switch.`);
  syncTopbarEnginePill();
}

export function syncLocalReadyBanner() {
  if (!dom.aiLocalReadyBanner) return;
  const state = getState();
  const first = state.discoveredLocalServers?.[0];
  const shouldShow = Boolean(
    first &&
      state.brain !== "local" &&
      !isActiveBrainReady() &&
      !state.ai.dismissedLocalBanner
  );
  dom.aiLocalReadyBanner.hidden = !shouldShow;
  if (shouldShow && dom.aiLocalReadyText) {
    const model = first.modelId || "Local Model";
    dom.aiLocalReadyText.textContent = `Local Neural AI Ready (${model}) — Switch to Local?`;
  }
}

export function syncAiConnectionState() {
  syncBrainPill();
  syncLocalReadyBanner();
  if (!dom.aiEmptyState || !dom.aiConnectedState) return;
  const ctx = getResolvedBrainContext();
  const provider = resolveActiveProvider(ctx);
  const ready = isActiveBrainReady();

  dom.aiEmptyState.hidden = ready;
  dom.aiConnectedState.hidden = !ready;

  if (!ready && dom.aiEmptyTitle && dom.aiEmptyDesc) {
    if (!ctx.isOnline && !ctx.gemmaReady) {
      dom.aiEmptyTitle.textContent = "Offline — no cached model loaded";
      dom.aiEmptyDesc.textContent =
        "Import a local .litertlm or .gguf file in Engine Settings → Offline to run Gemma 4 completely offline.";
      if (dom.aiSigninPuterBtn) dom.aiSigninPuterBtn.hidden = true;
      if (dom.aiDownloadGemmaBtn) {
        dom.aiDownloadGemmaBtn.hidden = false;
        dom.aiDownloadGemmaBtn.textContent = "Import Local .litertlm";
      }
    } else if (provider === "local") {
      dom.aiEmptyTitle.textContent = "Start or detect a Local Neural AI server";
      dom.aiEmptyDesc.textContent =
        "No local server (llama-server, Ollama, or LM Studio) is active yet. Open Engine Settings → Advanced to scan.";
      if (dom.aiSigninPuterBtn) dom.aiSigninPuterBtn.hidden = !ctx.isOnline;
      if (dom.aiDownloadGemmaBtn) {
        dom.aiDownloadGemmaBtn.hidden = false;
        dom.aiDownloadGemmaBtn.textContent = "Offline Gemma 4 E2B";
      }
    } else if (provider === "custom") {
      dom.aiEmptyTitle.textContent = "Connect a custom AI endpoint";
      dom.aiEmptyDesc.textContent =
        "Add a Server URL and Model ID in Engine Settings → Advanced.";
      if (dom.aiSigninPuterBtn) dom.aiSigninPuterBtn.hidden = !ctx.isOnline;
      if (dom.aiDownloadGemmaBtn) {
        dom.aiDownloadGemmaBtn.hidden = false;
        dom.aiDownloadGemmaBtn.textContent = "Offline Gemma 4 E2B";
      }
    } else {
      dom.aiEmptyTitle.textContent = "Unlock free AI in one click";
      dom.aiEmptyDesc.textContent =
        "Sign in with Puter to unlock free frontier AI online — or download Offline Gemma 4 E2B.";
      if (dom.aiSigninPuterBtn) dom.aiSigninPuterBtn.hidden = !ctx.isOnline;
      if (dom.aiDownloadGemmaBtn) {
        dom.aiDownloadGemmaBtn.hidden = false;
        dom.aiDownloadGemmaBtn.textContent = "Offline Gemma 4 E2B";
      }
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
  setStatus("Engine ready", "ready");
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
  dom.aiSigninPuterBtn = document.getElementById("ai-signin-puter-btn");
  dom.aiDownloadGemmaBtn = document.getElementById("ai-download-gemma-btn");
  dom.aiConnectEngineBtn = document.getElementById("ai-connect-engine-btn");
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

  dom.aiBrainPill?.addEventListener("click", () => openEngineDrawer());
  dom.aiConnectEngineBtn?.addEventListener("click", () => openEngineDrawer());
  dom.aiSigninPuterBtn?.addEventListener("click", () => {
    handlePuterSignInDirect();
  });
  dom.aiDownloadGemmaBtn?.addEventListener("click", () => {
    openEngineDrawer("offline");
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
  subscribe("network-changed", syncAiConnectionState);
  subscribe("local-servers-discovered", syncAiConnectionState);
  syncAiConnectionState();
}
