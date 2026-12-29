/**
 * langbuildX — 3-Tab Dual-Mode Engine Settings Drawer
 * Tab 1: Online (Puter.js) — lazy SDK, click-triggered sign-in, curated coding models
 * Tab 2: Offline (Gemma 4 E2B / E4B) — hardware preflight, OPFS streaming download/import, native launch
 * Tab 3: Advanced (Custom AI / Local Bridge) — OpenAI-compatible link, explicit Scan Local Servers, HF .gguf builder
 */

import {
  AI_PRESETS,
  loadEngineConfig,
  saveEngineConfig,
  fetchModels,
  testConnection,
  pingChat,
  buildLocalWeightCommands,
} from "../ai-connector.js";
import {
  DEFAULT_PUTER_MODEL,
  CURATED_PUTER_MODELS,
  shouldAutoRestorePuter,
  loadPuterSDK,
  signInWithPuter,
  signOutPuter,
  isPuterSignedIn,
  getPuterUser,
  listPuterModels,
  runPuterChat,
} from "../ai-puter.js";
import {
  OPENROUTER_DEFAULT_MODEL,
  loadOpenRouterConfig,
  saveOpenRouterKey,
  clearOpenRouterAuth,
  startOpenRouterOAuth,
} from "../ai-oauth.js";
import {
  GEMMA_MODELS,
  checkOfflineHardware,
  loadLiteRtModule,
  setActiveLiteRtEngine,
  getCachedGemmaModels,
  importLocalLitertlm,
  downloadGemmaModel,
  deleteCachedGemmaModel,
} from "../ai-offline-gemma.js";
import {
  VALID_BRAINS,
  loadActiveBrain,
  saveActiveBrain,
  resolveActiveProvider,
  formatBrainLabel,
  discoverLocalServers,
  getProviderHealth,
  resetCircuitBreaker,
} from "../ai-router.js";
import {
  isNative,
  platform,
  openFile,
  detectLocalAiBinaries,
  startManagedBackend,
  stopManagedLlama,
  getManagedLlamaStatus,
} from "../platform.js";
import { getState, el, emit, subscribe, showToast } from "../state.js";

const ENGINE_STATUS_LABELS = {
  offline: "Offline",
  connected: "Connected",
  unreachable: "Unreachable",
};

const dom = {};
let activeTransferAbort = null;
let managedPollTimer = null;

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`;
  return `${n} B`;
}

export function isAiEngineConfigured() {
  const { engine } = getState();
  return Boolean(
    engine.baseUrl &&
      engine.baseUrl.trim() &&
      engine.modelId &&
      engine.modelId.trim()
  );
}

export function getResolvedBrainContext() {
  const state = getState();
  const orCfg = loadOpenRouterConfig();
  const openRouterKey = state.openrouter?.apiKey || orCfg?.apiKey || "";
  const openRouterConnected = Boolean(state.openrouter?.connected || openRouterKey);
  return {
    brain: state.brain,
    isOnline: state.isOnline,
    puterSignedIn: Boolean(state.puter?.signedIn),
    puterModel: state.puter?.model || DEFAULT_PUTER_MODEL,
    openRouterConnected,
    openRouterModel: state.openrouter?.model || orCfg?.modelId || OPENROUTER_DEFAULT_MODEL,
    gemmaReady: Boolean(state.gemma?.ready),
    gemmaModelId: state.gemma?.loadedModelId || state.gemma?.selectedModelId || "gemma-4-E2B",
    localServer: state.localServer,
    engineConfig: state.engine,
  };
}

function getProviderChainStatus(providerId, ctx) {
  const health = getProviderHealth(providerId);
  if (health.status === "exhausted") return "exhausted";
  if (health.status === "auth_error" || health.status === "auth") return "auth";
  if (health.status === "cooldown") return "cooldown";

  if (providerId === "puter") return ctx.puterSignedIn && ctx.isOnline ? "ready" : "unconfigured";
  if (providerId === "openrouter") return ctx.openRouterConnected && ctx.isOnline ? "ready" : "unconfigured";
  if (providerId === "custom") return isAiEngineConfigured() && ctx.isOnline ? "ready" : "unconfigured";
  if (providerId === "local") return Boolean(ctx.localServer?.baseUrl) ? "ready" : "unconfigured";
  if (providerId === "gemma-offline") return Boolean(ctx.gemmaReady) ? "ready" : "unconfigured";
  return "unconfigured";
}

function formatHealthBadgeText(health, configured) {
  if (health.status === "exhausted") return "Exhausted";
  if (health.status === "auth_error" || health.status === "auth") return "Auth Error";
  if (health.status === "cooldown") return "Cooldown";
  return configured ? "Healthy" : "Idle";
}

function getHealthBadgeDataAttr(health, configured) {
  if (health.status === "exhausted") return "exhausted";
  if (health.status === "auth_error" || health.status === "auth") return "auth";
  if (health.status === "cooldown") return "cooldown";
  return configured ? "healthy" : "unconfigured";
}

export function renderFailoverOrderStrip() {
  if (!dom.failoverOrderChain) return;
  const ctx = getResolvedBrainContext();
  const ordered = [
    { id: "puter", label: "Puter" },
    { id: "openrouter", label: "OpenRouter Free" },
    { id: "custom", label: "Backup API" },
    { id: "local", label: "Local" },
    { id: "gemma-offline", label: "Gemma 4" },
  ];

  dom.failoverOrderChain.replaceChildren();
  ordered.forEach((step, idx) => {
    const status = getProviderChainStatus(step.id, ctx);
    const chip = el("span", "failover-step");
    chip.dataset.status = status;
    chip.dataset.provider = step.id;
    const dot = el("span", "failover-dot");
    dot.dataset.status = status;
    dot.setAttribute("aria-hidden", "true");
    const name = el("span", "failover-step-label", step.label);
    chip.append(dot, name);
    dom.failoverOrderChain.appendChild(chip);

    if (idx < ordered.length - 1) {
      const arrow = el("span", "failover-arrow", "→");
      arrow.setAttribute("aria-hidden", "true");
      dom.failoverOrderChain.appendChild(arrow);
    }
  });
}

export function syncEngineHealthUI() {
  const ctx = getResolvedBrainContext();

  // Puter health badge + reset
  if (dom.puterHealthBadge) {
    const h = getProviderHealth("puter");
    const tripped = h.status !== "healthy";
    dom.puterHealthBadge.dataset.health = getHealthBadgeDataAttr(h, ctx.puterSignedIn);
    dom.puterHealthBadge.textContent = formatHealthBadgeText(h, ctx.puterSignedIn);
    dom.puterHealthBadge.title = h.reason || "";
    if (dom.puterResetCbBtn) dom.puterResetCbBtn.hidden = !tripped;
  }

  // OpenRouter health badge + reset
  if (dom.openRouterHealthBadge) {
    const h = getProviderHealth("openrouter");
    const tripped = h.status !== "healthy";
    dom.openRouterHealthBadge.dataset.health = getHealthBadgeDataAttr(h, ctx.openRouterConnected);
    dom.openRouterHealthBadge.textContent = formatHealthBadgeText(h, ctx.openRouterConnected);
    dom.openRouterHealthBadge.title = h.reason || "";
    if (dom.openRouterResetCbBtn) dom.openRouterResetCbBtn.hidden = !tripped;
  }

  renderFailoverOrderStrip();
}

export function syncTopbarEnginePill() {
  const ctx = getResolvedBrainContext();
  const provider = resolveActiveProvider(ctx);
  const label = formatBrainLabel(ctx);

  const isConnected = provider !== "none" && (
    (provider === "puter" && ctx.puterSignedIn) ||
    (provider === "openrouter" && ctx.openRouterConnected) ||
    (provider === "gemma-offline" && ctx.gemmaReady) ||
    (provider === "local" && Boolean(ctx.localServer?.baseUrl)) ||
    (provider === "custom" && isAiEngineConfigured())
  );

  if (dom.engineStatusDot) {
    dom.engineStatusDot.dataset.status = isConnected ? "connected" : "offline";
  }
  if (dom.engineBtnLabel) {
    if (provider === "puter" && ctx.puterSignedIn) dom.engineBtnLabel.textContent = "Puter";
    else if (provider === "openrouter" && ctx.openRouterConnected) dom.engineBtnLabel.textContent = "OpenRouter";
    else if (provider === "gemma-offline" && ctx.gemmaReady) dom.engineBtnLabel.textContent = "Gemma 4";
    else if (provider === "local") dom.engineBtnLabel.textContent = "Local";
    else if (provider === "custom") dom.engineBtnLabel.textContent = "API";
    else dom.engineBtnLabel.textContent = "Engine";
  }
  if (dom.engineBtn) {
    dom.engineBtn.title = `Engine Settings — ${label}`;
  }
  if (dom.engineStatusPill) {
    dom.engineStatusPill.dataset.status = isConnected ? "connected" : "offline";
    dom.engineStatusPill.textContent = isConnected ? label : "Setup needed";
  }
}

export function setEngineStatus(status) {
  const state = getState();
  const safeStatus = ENGINE_STATUS_LABELS[status] ? status : "offline";
  state.engine.status = safeStatus;
  syncTopbarEnginePill();
}

export function setEngineTab(tabId) {
  const target = tabId === "offline" || tabId === "advanced" ? tabId : "online";
  for (const tab of dom.engineTabs || []) {
    tab.setAttribute("aria-selected", String(tab.dataset.engineTab === target));
  }
  for (const [key, panel] of Object.entries(dom.enginePanels || {})) {
    if (panel) panel.hidden = key !== target;
  }
  if (target === "offline") {
    refreshOfflineHardwareAndCache();
  }
}

export function openEngineDrawer(tabId) {
  if (tabId && typeof tabId === "string") {
    setEngineTab(tabId);
  }
  syncEngineHealthUI();
  if (dom.engineDrawer && !dom.engineDrawer.open) {
    dom.engineDrawer.showModal();
  }
}

function persistEngineConfig() {
  const { engine } = getState();
  saveEngineConfig({
    presetId: engine.presetId,
    baseUrl: engine.baseUrl,
    modelId: engine.modelId,
    apiKey: engine.apiKey,
    rememberKey: engine.rememberKey,
  });
  emit("engine-config-changed");
  syncTopbarEnginePill();
}

function renderBox(boxEl, { kind = "loading", title = "", message = "", hint = "", command = "" } = {}) {
  if (!boxEl) return;
  boxEl.hidden = false;
  boxEl.dataset.kind = kind;
  boxEl.innerHTML = "";

  const isCorsTip = (text) => /OLLAMA_ORIGINS|\bCORS\b/i.test(String(text || ""));
  const nativeHint = "Make sure Ollama, litert-lm, or llama-server is running locally on that port.";

  let displayMessage = message;
  let displayHint = hint;
  let cmdText = command || (hint && hint.includes("OLLAMA_ORIGINS=* ollama serve") ? "OLLAMA_ORIGINS=* ollama serve" : "");

  if (isNative) {
    if (isCorsTip(displayMessage)) displayMessage = nativeHint;
    if (isCorsTip(displayHint)) displayHint = nativeHint;
    if (isCorsTip(cmdText)) cmdText = "";
  }

  if (title) boxEl.appendChild(el("p", "engine-result-title", title));
  if (displayMessage) boxEl.appendChild(el("p", "engine-result-msg", displayMessage));
  if (displayHint && (!isNative || displayHint !== displayMessage)) {
    boxEl.appendChild(el("p", "engine-result-tip", displayHint));
  }
  if (cmdText) {
    boxEl.appendChild(buildCommandCard({ label: "Quick Fix Command", code: cmdText }));
  }
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); } catch {}
  document.body.removeChild(ta);
}

function copyTextWithFeedback(text, buttonEl) {
  const markCopied = () => {
    if (!buttonEl) return;
    const prev = buttonEl.textContent;
    buttonEl.textContent = "Copied!";
    buttonEl.disabled = true;
    setTimeout(() => {
      buttonEl.textContent = prev || "Copy";
      buttonEl.disabled = false;
    }, 1500);
  };
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    navigator.clipboard.writeText(text).then(markCopied, () => {
      fallbackCopy(text);
      markCopied();
    });
  } else {
    fallbackCopy(text);
    markCopied();
  }
}

function buildCommandCard({ label, code, muted = false, copyLabel = "Copy" }) {
  const card = el("div", `engine-cmd-card${muted ? " is-muted" : ""}`);
  const head = el("div", "engine-cmd-head");
  head.appendChild(el("span", "engine-cmd-label", label));
  if (code) {
    const copyBtn = el("button", "engine-copy-btn", copyLabel);
    copyBtn.type = "button";
    copyBtn.addEventListener("click", () => copyTextWithFeedback(code, copyBtn));
    head.appendChild(copyBtn);
  }
  card.appendChild(head);
  card.appendChild(el("pre", "engine-cmd-code", code || "Not applicable for local .gguf file paths."));
  return card;
}

// =====================================================================
// Tab 1: Online (Puter.js)
// =====================================================================

function populatePuterModels(models = CURATED_PUTER_MODELS) {
  if (!dom.puterModelSelect) return;
  const state = getState();
  const list = Array.isArray(models) && models.length ? models : CURATED_PUTER_MODELS;
  state.puter.models = [...list];
  const current = state.puter.model || list[0];

  dom.puterModelSelect.innerHTML = "";
  for (const id of list) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = id;
    if (id === current) opt.selected = true;
    dom.puterModelSelect.appendChild(opt);
  }
}

function syncPuterUI() {
  const { puter } = getState();
  const signedIn = Boolean(puter?.signedIn);
  if (dom.puterSigninBtn) dom.puterSigninBtn.hidden = signedIn;
  if (dom.puterSignoutBtn) dom.puterSignoutBtn.hidden = !signedIn;
  if (dom.puterUserBadge) {
    const username = puter?.user?.username || puter?.user?.name || puter?.user?.email || "";
    dom.puterUserBadge.hidden = !signedIn;
    dom.puterUserBadge.textContent = username ? `Signed in: ${username}` : "Signed in";
  }
  syncTopbarEnginePill();
}

export async function handlePuterSignInDirect() {
  const state = getState();
  if (dom.puterSigninBtn) dom.puterSigninBtn.disabled = true;
  renderBox(dom.puterResultBox, {
    kind: "loading",
    title: "Signing in with Puter…",
    message: "Complete the popup window to connect free online models.",
  });

  try {
    await signInWithPuter();
    const user = await getPuterUser();
    state.puter.signedIn = true;
    state.puter.user = user;
    syncPuterUI();
    emit("brain-changed", state.brain);

    const models = await listPuterModels();
    populatePuterModels(models);

    renderBox(dom.puterResultBox, {
      kind: "success",
      title: "Puter Connected",
      message: user?.username ? `Signed in as ${user.username}. Ready for online AI.` : "Signed in and ready for online AI.",
    });
    showToast("Signed in with Puter!", "success");
  } catch (err) {
    state.puter.signedIn = isPuterSignedIn();
    syncPuterUI();
    renderBox(dom.puterResultBox, {
      kind: "error",
      title: "Sign-in could not complete",
      message: err?.message || "Popup auth failed. Use Offline (Gemma 4) or Advanced Custom API as a fallback.",
    });
  } finally {
    if (dom.puterSigninBtn) dom.puterSigninBtn.disabled = false;
  }
}

async function handlePuterSignOut() {
  const state = getState();
  await signOutPuter();
  state.puter.signedIn = false;
  state.puter.user = null;
  syncPuterUI();
  emit("brain-changed", state.brain);
  renderBox(dom.puterResultBox, {
    kind: "loading",
    title: "Signed out",
    message: "Puter session cleared. Offline Gemma 4 or Advanced providers remain available.",
  });
  showToast("Signed out of Puter.", "info");
}

async function handlePuterRefreshModels() {
  if (!dom.puterRefreshModelsBtn) return;
  dom.puterRefreshModelsBtn.disabled = true;
  try {
    const models = await listPuterModels();
    populatePuterModels(models);
    showToast(`Loaded ${models.length} Puter models.`, "info");
  } catch {
    populatePuterModels(CURATED_PUTER_MODELS);
  } finally {
    dom.puterRefreshModelsBtn.disabled = false;
  }
}

async function handlePuterTestChat() {
  const state = getState();
  if (!state.puter.signedIn) {
    renderBox(dom.puterResultBox, {
      kind: "error",
      title: "Sign in first",
      message: "Click Sign in with Puter above to test online chat.",
    });
    return;
  }
  if (dom.puterTestBtn) dom.puterTestBtn.disabled = true;
  const model = state.puter.model || CURATED_PUTER_MODELS[0];
  renderBox(dom.puterResultBox, {
    kind: "loading",
    title: "Testing Puter chat…",
    message: `Sending a quick probe to ${model}`,
  });
  try {
    const res = await runPuterChat({
      model,
      messages: [{ role: "user", content: "Reply with the single word: OK" }],
      stream: false,
    });
    renderBox(dom.puterResultBox, {
      kind: "success",
      title: `Ready · ${model}`,
      message: res?.text ? `Response: ${res.text.slice(0, 120)}` : "Chat endpoint responded cleanly.",
    });
  } catch (err) {
    renderBox(dom.puterResultBox, {
      kind: "error",
      title: "Quick Test Failed",
      message: err?.message || "Unable to complete Puter chat request.",
    });
  } finally {
    if (dom.puterTestBtn) dom.puterTestBtn.disabled = false;
  }
}

async function maybeAutoRestorePuterOnBoot() {
  // CRITICAL CHECK #3: NEVER inject js.puter.com on fresh offline/unauthenticated boot.
  if (!shouldAutoRestorePuter()) return;
  const state = getState();
  try {
    await loadPuterSDK();
    if (isPuterSignedIn()) {
      state.puter.signedIn = true;
      state.puter.user = await getPuterUser();
      syncPuterUI();
      emit("brain-changed", state.brain);
      const models = await listPuterModels();
      populatePuterModels(models);
    }
  } catch {
    // Stay quiet on boot restore failure; user can sign in explicitly.
  }
}

// =====================================================================
// Tab 1b: Online (OpenRouter Free PKCE + Manual Key Fallback)
// =====================================================================

export function syncOpenRouterFromStorage() {
  const state = getState();
  const cfg = loadOpenRouterConfig();
  state.openrouter = {
    ...state.openrouter,
    connected: Boolean(cfg?.apiKey),
    apiKey: cfg?.apiKey || "",
    model: cfg?.modelId || OPENROUTER_DEFAULT_MODEL,
    remember: Boolean(cfg?.remember),
  };
  syncOpenRouterUI();
  emit("brain-changed", state.brain);
}

function syncOpenRouterUI() {
  const state = getState();
  const connected = Boolean(state.openrouter?.connected || state.openrouter?.apiKey);
  if (dom.openRouterSigninBtn) dom.openRouterSigninBtn.hidden = connected;
  if (dom.openRouterSignoutBtn) dom.openRouterSignoutBtn.hidden = !connected;
  if (dom.openRouterUserBadge) {
    dom.openRouterUserBadge.hidden = !connected;
    dom.openRouterUserBadge.textContent = connected ? "Connected" : "";
  }
  if (dom.openRouterModelInput && !dom.openRouterModelInput.matches(":focus")) {
    dom.openRouterModelInput.value = state.openrouter?.model || OPENROUTER_DEFAULT_MODEL;
  }
  if (dom.openRouterRememberKey) {
    dom.openRouterRememberKey.checked = Boolean(state.openrouter?.remember);
  }
  syncEngineHealthUI();
  syncTopbarEnginePill();
}

async function handleOpenRouterSignIn() {
  if (dom.openRouterSigninBtn) dom.openRouterSigninBtn.disabled = true;
  renderBox(dom.openRouterResultBox, {
    kind: "loading",
    title: "Starting OpenRouter sign-in…",
    message: "Redirecting to OpenRouter PKCE authorization.",
  });
  try {
    const remember = Boolean(dom.openRouterRememberKey?.checked);
    const res = await startOpenRouterOAuth({ remember });
    if (res?.apiKey) {
      resetCircuitBreaker("openrouter");
      syncOpenRouterFromStorage();
      renderBox(dom.openRouterResultBox, {
        kind: "success",
        title: "OpenRouter Free Connected",
        message: `Ready with ${getState().openrouter.model || OPENROUTER_DEFAULT_MODEL}.`,
      });
      showToast("Connected OpenRouter Free!", "success");
    } else if (res?.error) {
      renderBox(dom.openRouterResultBox, {
        kind: "error",
        title: "Could not start sign-in",
        message: res.error,
      });
    }
  } catch (err) {
    renderBox(dom.openRouterResultBox, {
      kind: "error",
      title: "Sign-in failed",
      message: err?.message || "Use the paste-key fallback below if redirects are blocked.",
    });
  } finally {
    if (dom.openRouterSigninBtn) dom.openRouterSigninBtn.disabled = false;
  }
}

function handleOpenRouterSignOut() {
  clearOpenRouterAuth();
  resetCircuitBreaker("openrouter");
  const state = getState();
  state.openrouter = {
    ...state.openrouter,
    connected: false,
    apiKey: "",
  };
  if (dom.openRouterKeyInput) dom.openRouterKeyInput.value = "";
  syncOpenRouterUI();
  emit("brain-changed", state.brain);
  renderBox(dom.openRouterResultBox, {
    kind: "loading",
    title: "Disconnected",
    message: "OpenRouter key cleared.",
  });
  showToast("Disconnected OpenRouter.", "info");
}

function handleOpenRouterSaveKey() {
  const key = (dom.openRouterKeyInput?.value || "").trim();
  if (!key) {
    renderBox(dom.openRouterResultBox, {
      kind: "error",
      title: "Missing API key",
      message: "Paste an OpenRouter key starting with sk-or- first.",
    });
    return;
  }
  const remember = Boolean(dom.openRouterRememberKey?.checked);
  const modelId = (dom.openRouterModelInput?.value || "").trim() || OPENROUTER_DEFAULT_MODEL;
  saveOpenRouterKey(key, { remember, modelId });
  resetCircuitBreaker("openrouter");
  syncOpenRouterFromStorage();
  if (dom.openRouterKeyInput) dom.openRouterKeyInput.value = "";
  if (dom.openRouterManualDetails) dom.openRouterManualDetails.open = false;
  renderBox(dom.openRouterResultBox, {
    kind: "success",
    title: "OpenRouter Key Saved",
    message: remember ? `Saved locally for ${modelId}.` : `Stored for this session only (${modelId}).`,
  });
  showToast("OpenRouter Free ready!", "success");
}

function handleResetCircuitBreaker(providerId, label) {
  resetCircuitBreaker(providerId);
  syncEngineHealthUI();
  syncTopbarEnginePill();
  emit("brain-changed", getState().brain);
  showToast(`${label} circuit breaker reset.`, "info");
}

// =====================================================================
// Tab 2: Offline (Gemma 4 E2B / E4B)
// =====================================================================

function updateProgressUI({ loadedBytes = 0, totalBytes = 0, percent = 0, label = "" } = {}) {
  if (!dom.offlineProgressWrap || !dom.offlineProgressBar || !dom.offlineProgressLabel) return;
  const clamped = Math.max(0, Math.min(100, Math.round(percent || 0)));
  dom.offlineProgressWrap.hidden = false;
  dom.offlineProgressBar.style.width = `${clamped}%`;
  dom.offlineProgressTrack?.setAttribute("aria-valuenow", String(clamped));
  const detail = totalBytes > 0
    ? `${formatBytes(loadedBytes)} / ${formatBytes(totalBytes)} (${clamped}%)`
    : `${formatBytes(loadedBytes)}`;
  dom.offlineProgressLabel.textContent = label ? `${label} — ${detail}` : detail;
}

function hideProgressUI() {
  if (dom.offlineProgressWrap) dom.offlineProgressWrap.hidden = true;
  if (dom.offlineProgressBar) dom.offlineProgressBar.style.width = "0%";
}

function renderHardwareBadge(hw) {
  if (!dom.offlineHwBadge) return;
  dom.offlineHwBadge.innerHTML = "";
  const addPill = (text, tone = "muted") => {
    const p = el("span", "hw-pill", text);
    p.dataset.tone = tone;
    dom.offlineHwBadge.appendChild(p);
  };

  if (hw?.isNative) {
    addPill("Native Desktop", "ok");
  }
  addPill(hw?.hasWebGPU ? `WebGPU: Ready` : "WebGPU: Unavailable (CPU/WASM)", hw?.hasWebGPU ? "ok" : "warn");
  if (hw?.deviceMemoryGB) {
    addPill(`RAM: ~${hw.deviceMemoryGB} GB`, hw.deviceMemoryGB >= 8 ? "ok" : "warn");
  } else {
    addPill("RAM: Unknown", "muted");
  }
  if (!hw?.isNative) {
    addPill(
      hw?.crossOriginIsolated ? "Isolated: Multi-thread" : "Not Isolated: Single-thread WASM",
      hw?.crossOriginIsolated ? "ok" : "warn"
    );
  }
  if (hw?.opfsAvailable === false) {
    addPill("OPFS: Unavailable", "warn");
  }

  if (dom.offlineIsolationWarning) {
    const warn = hw?.isolationWarning || "";
    dom.offlineIsolationWarning.hidden = !warn;
    dom.offlineIsolationWarning.textContent = warn;
  }
}

function renderOfflineModelCards() {
  if (!dom.offlineModelCards) return;
  const state = getState();
  const cachedIds = new Set((state.gemma.cachedModels || []).map((m) => m.modelId));
  const hw = state.gemma.hardware;
  dom.offlineModelCards.innerHTML = "";

  for (const model of Object.values(GEMMA_MODELS)) {
    const isCached = cachedIds.has(model.id);
    const isLoaded = state.gemma.ready && state.gemma.loadedModelId === model.id;
    const cachedMeta = (state.gemma.cachedModels || []).find((m) => m.modelId === model.id);
    const sizeText = cachedMeta?.sizeBytes
      ? `${formatBytes(cachedMeta.sizeBytes)} cached`
      : `~${model.approxSizeGB} GB download`;

    const card = el("div", `offline-model-card${isLoaded ? " is-active" : ""}`);
    const head = el("div", "offline-model-head");
    const titleWrap = el("div");
    titleWrap.appendChild(el("div", "offline-model-name", model.name));
    titleWrap.appendChild(el("div", "offline-model-meta", `${sizeText} · min ${model.minRamGB} GB RAM`));
    head.appendChild(titleWrap);

    if (isLoaded) {
      head.appendChild(el("span", "offline-model-badge is-cached", "Active"));
    } else if (isCached) {
      head.appendChild(el("span", "offline-model-badge is-cached", "Cached"));
    } else if (model.recommended) {
      head.appendChild(el("span", "offline-model-badge", "Recommended"));
    } else if (hw?.deviceMemoryGB && hw.deviceMemoryGB < model.minRamGB) {
      head.appendChild(el("span", "offline-model-badge is-warn", "< 8 GB RAM"));
    }
    card.appendChild(head);

    if (model.id === "gemma-4-E4B" && hw?.e4bAdvisory) {
      card.appendChild(el("div", "engine-hint", hw.e4bAdvisory));
    }

    const actions = el("div", "offline-model-actions");

    if (!isCached) {
      const dlBtn = el("button", "engine-btn-primary", "Download");
      dlBtn.type = "button";
      dlBtn.disabled = Boolean(state.gemma.downloading);
      dlBtn.addEventListener("click", () => handleDownloadGemma(model.id));
      actions.appendChild(dlBtn);
    } else {
      const loadBtn = el("button", isLoaded ? "secondary-btn" : "engine-btn-primary", isLoaded ? "Reload" : "Load");
      loadBtn.type = "button";
      loadBtn.addEventListener("click", () => handleLoadGemma(model.id));
      actions.appendChild(loadBtn);

      const delBtn = el("button", "secondary-btn", `Delete Cache (Free ${cachedMeta?.sizeBytes ? formatBytes(cachedMeta.sizeBytes) : `~${model.approxSizeGB} GB`})`);
      delBtn.type = "button";
      delBtn.addEventListener("click", () => handleDeleteGemma(model.id));
      actions.appendChild(delBtn);
    }

    card.appendChild(actions);
    dom.offlineModelCards.appendChild(card);
  }
}

async function refreshOfflineHardwareAndCache() {
  const state = getState();
  try {
    const [hw, cached] = await Promise.all([checkOfflineHardware(), getCachedGemmaModels()]);
    state.gemma.hardware = hw;
    state.gemma.cachedModels = Array.isArray(cached) ? cached : [];
    if (state.gemma.cachedModels.length > 0 && !state.gemma.selectedModelId) {
      state.gemma.selectedModelId = state.gemma.cachedModels[0].modelId;
    }
    renderHardwareBadge(hw);
    renderOfflineModelCards();
  } catch {
    renderHardwareBadge(null);
    renderOfflineModelCards();
  }
}

async function handleDownloadGemma(modelId) {
  const state = getState();
  if (activeTransferAbort) activeTransferAbort.abort();
  const controller = new AbortController();
  activeTransferAbort = controller;
  state.gemma.downloading = true;
  renderOfflineModelCards();

  updateProgressUI({ loadedBytes: 0, totalBytes: 0, percent: 0, label: `Downloading ${modelId}` });

  try {
    await downloadGemmaModel({
      modelId,
      signal: controller.signal,
      onProgress: (p) => updateProgressUI({ ...p, label: `Downloading ${modelId}` }),
    });
    hideProgressUI();
    state.gemma.downloading = false;
    state.gemma.selectedModelId = modelId;
    await refreshOfflineHardwareAndCache();
    renderBox(dom.offlineResultBox, {
      kind: "success",
      title: `${modelId} cached`,
      message: "Model saved to browser OPFS cache. Click Load to activate it offline.",
    });
    showToast(`${modelId} downloaded!`, "success");
  } catch (err) {
    hideProgressUI();
    state.gemma.downloading = false;
    await refreshOfflineHardwareAndCache();
    if (err?.name === "AbortError") {
      renderBox(dom.offlineResultBox, { kind: "loading", title: "Download cancelled", message: "Partial cache removed cleanly." });
    } else {
      renderBox(dom.offlineResultBox, {
        kind: "error",
        title: "Download unavailable",
        message: err?.message || "Could not download model. You can import a local .litertlm file below.",
      });
    }
  } finally {
    if (activeTransferAbort === controller) activeTransferAbort = null;
  }
}

async function handleImportLitertlmFile(file) {
  if (!file) return;
  const state = getState();
  const modelId = dom.offlineImportModelSelect?.value || "gemma-4-E2B";
  if (activeTransferAbort) activeTransferAbort.abort();
  const controller = new AbortController();
  activeTransferAbort = controller;
  state.gemma.downloading = true;
  renderOfflineModelCards();

  updateProgressUI({ loadedBytes: 0, totalBytes: file.size || 0, percent: 0, label: `Importing ${file.name}` });

  try {
    await importLocalLitertlm(file, {
      modelId,
      signal: controller.signal,
      onProgress: (p) => updateProgressUI({ ...p, label: `Importing ${file.name}` }),
    });
    hideProgressUI();
    state.gemma.downloading = false;
    state.gemma.selectedModelId = modelId;
    await refreshOfflineHardwareAndCache();
    renderBox(dom.offlineResultBox, {
      kind: "success",
      title: "Local model imported",
      message: `Streamed ${file.name} directly into OPFS as ${modelId}. Click Load to activate.`,
    });
    showToast(`Imported ${file.name} into OPFS!`, "success");
  } catch (err) {
    hideProgressUI();
    state.gemma.downloading = false;
    await refreshOfflineHardwareAndCache();
    if (err?.name === "AbortError") {
      renderBox(dom.offlineResultBox, { kind: "loading", title: "Import cancelled", message: "Partial file cleaned up." });
    } else {
      renderBox(dom.offlineResultBox, {
        kind: "error",
        title: "Import failed",
        message: err?.message || "Unable to stream .litertlm file into OPFS.",
      });
    }
  } finally {
    if (activeTransferAbort === controller) activeTransferAbort = null;
  }
}

async function handleLoadGemma(modelId) {
  const state = getState();
  renderBox(dom.offlineResultBox, {
    kind: "loading",
    title: `Loading ${modelId}…`,
    message: "Initializing LiteRT-LM runtime (lazy load).",
  });

  try {
    const mod = await loadLiteRtModule();
    if (!mod) {
      throw new Error("LiteRT-LM runtime module is unavailable in this environment.");
    }
    if (typeof mod.loadModel === "function") {
      const engine = await mod.loadModel(modelId);
      setActiveLiteRtEngine(engine, modelId);
    } else if (typeof mod.LiteRtLm?.load === "function") {
      const engine = await mod.LiteRtLm.load(modelId);
      setActiveLiteRtEngine(engine, modelId);
    } else {
      setActiveLiteRtEngine(mod, modelId);
    }
    state.gemma.ready = true;
    state.gemma.loadedModelId = modelId;
    state.gemma.selectedModelId = modelId;
    renderOfflineModelCards();
    syncTopbarEnginePill();
    emit("brain-changed", state.brain);
    renderBox(dom.offlineResultBox, {
      kind: "success",
      title: `${modelId} active`,
      message: "Offline Gemma 4 is loaded and ready to run.",
    });
    showToast(`Offline ${modelId} ready!`, "success");
  } catch (err) {
    state.gemma.ready = false;
    syncTopbarEnginePill();
    renderBox(dom.offlineResultBox, {
      kind: "error",
      title: "Could not load runtime",
      message: err?.message || "LiteRT-LM failed to initialize in this browser. On Desktop, use native litert-lm / llama-server launch below.",
    });
  }
}

async function handleDeleteGemma(modelId) {
  const state = getState();
  try {
    await deleteCachedGemmaModel(modelId);
    if (state.gemma.loadedModelId === modelId) {
      state.gemma.ready = false;
      state.gemma.loadedModelId = "";
      setActiveLiteRtEngine(null, modelId);
    }
    await refreshOfflineHardwareAndCache();
    syncTopbarEnginePill();
    emit("brain-changed", state.brain);
    showToast(`Removed cached ${modelId}.`, "info");
  } catch (err) {
    showToast(err?.message || "Failed to delete cached model.", "error");
  }
}

// =====================================================================
// Native Desktop Managed Backends (litert-lm / llama-server)
// =====================================================================

function stopManagedPoll() {
  if (managedPollTimer) {
    clearInterval(managedPollTimer);
    managedPollTimer = null;
  }
}

function setManagedStatus(text, kind = "idle") {
  if (!dom.managedLlamaStatus) return;
  dom.managedLlamaStatus.textContent = text;
  dom.managedLlamaStatus.dataset.state = kind;
}

function renderManagedBins(bins) {
  if (!dom.managedLlamaBins) return;
  dom.managedLlamaBins.innerHTML = "";
  const items = [
    ["litert-lm", Boolean(bins?.litert_lm)],
    ["llama-server", Boolean(bins?.llama_server)],
    ["ollama", Boolean(bins?.ollama)],
  ];
  for (const [name, found] of items) {
    const pill = el("span", "local-bin-pill", `${found ? "● " : "○ "}${name}`);
    pill.dataset.found = String(found);
    dom.managedLlamaBins.appendChild(pill);
  }
}

function updateManagedLogs(logs = []) {
  if (!dom.managedLlamaLogs) return;
  const text = Array.isArray(logs) ? logs.slice(-40).join("\n").trim() : "";
  dom.managedLlamaLogs.hidden = !text;
  dom.managedLlamaLogs.textContent = text;
  if (text) dom.managedLlamaLogs.scrollTop = dom.managedLlamaLogs.scrollHeight;
}

function startHealthPolling(port = 8080) {
  stopManagedPoll();
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  let attempts = 0;
  managedPollTimer = setInterval(async () => {
    attempts += 1;
    try {
      const status = await getManagedLlamaStatus();
      updateManagedLogs(status?.logs);
      if (!status?.running && attempts > 2) {
        stopManagedPoll();
        setManagedStatus("Stopped", "idle");
        if (dom.managedLlamaStartBtn) dom.managedLlamaStartBtn.disabled = false;
        if (dom.managedLitertStartBtn) dom.managedLitertStartBtn.disabled = false;
        if (dom.managedLlamaStopBtn) dom.managedLlamaStopBtn.disabled = true;
        return;
      }
      const modelsRes = await fetchModels({ baseUrl });
      if (modelsRes?.ok) {
        stopManagedPoll();
        const modelId = modelsRes.models?.[0]?.id || dom.managedLlamaModelInput?.value.trim() || "local-model";
        const state = getState();
        state.localServer = {
          baseUrl,
          modelId,
          models: modelsRes.models || [],
          latencyMs: modelsRes.latencyMs || 0,
        };
        setEngineStatus("connected");
        setManagedStatus(`Ready · ${modelId}`, "healthy");
        emit("brain-changed", state.brain);
        showToast(`Local AI server is ready (${modelId})!`, "success");
      } else if (attempts >= 45) {
        stopManagedPoll();
        setManagedStatus("Still loading — check logs", "idle");
      }
    } catch {
      if (attempts >= 45) stopManagedPoll();
    }
  }, 1500);
}

async function handleStartManagedBackend(backend) {
  const raw = dom.managedLlamaModelInput?.value.trim() || (backend === "litert-lm" ? "gemma-4-E2B" : "ggml-org/gemma-4-E2B-GGUF");
  const isGgufFile = /\.gguf$/i.test(raw) && !/^https?:\/\//i.test(raw);
  const args = backend === "litert-lm"
    ? ["--model", raw, "--port", "8080"]
    : isGgufFile
      ? ["-m", raw, "--port", "8080", "-c", "4096", "-ngl", "0"]
      : ["-hf", raw, "--port", "8080", "-c", "4096", "-ngl", "0"];

  if (dom.managedLlamaStartBtn) dom.managedLlamaStartBtn.disabled = true;
  if (dom.managedLitertStartBtn) dom.managedLitertStartBtn.disabled = true;
  if (dom.managedLlamaStopBtn) dom.managedLlamaStopBtn.disabled = false;
  setManagedStatus(`Starting ${backend}…`, "idle");
  updateManagedLogs([`Launching ${backend} ${args.join(" ")}`]);

  const res = await startManagedBackend(backend, args);
  if (res?.error) {
    setManagedStatus(res.error, "error");
    if (dom.managedLlamaStartBtn) dom.managedLlamaStartBtn.disabled = false;
    if (dom.managedLitertStartBtn) dom.managedLitertStartBtn.disabled = false;
    if (dom.managedLlamaStopBtn) dom.managedLlamaStopBtn.disabled = true;
    showToast(res.error, "error");
    return;
  }
  getState().managedLlama = {
    ...getState().managedLlama,
    running: true,
    pid: res?.pid ?? null,
    port: res?.port ?? 8080,
    modelId: raw,
    status: res?.status || "starting",
  };
  startHealthPolling(res?.port ?? 8080);
}

async function handleStopManagedLlama() {
  stopManagedPoll();
  const res = await stopManagedLlama();
  getState().managedLlama.running = false;
  getState().managedLlama.status = "idle";
  if (dom.managedLlamaStartBtn) dom.managedLlamaStartBtn.disabled = false;
  if (dom.managedLitertStartBtn) dom.managedLitertStartBtn.disabled = false;
  if (dom.managedLlamaStopBtn) dom.managedLlamaStopBtn.disabled = true;
  setManagedStatus(res?.stopped ? "Stopped" : "Idle", "idle");
  showToast("Local AI backend stopped.", "info");
}

// =====================================================================
// Tab 3: Advanced (Custom AI / Local Bridge)
// =====================================================================

function populateModelsDatalist(models = []) {
  if (!dom.engineModelsDatalist) return;
  dom.engineModelsDatalist.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (const m of models) {
    const id = typeof m === "string" ? m : m?.id;
    if (!id) continue;
    const opt = document.createElement("option");
    opt.value = id;
    frag.appendChild(opt);
  }
  dom.engineModelsDatalist.appendChild(frag);
}

function syncPresetHighlights() {
  if (!dom.enginePresets) return;
  const currentUrl = (getState().engine.baseUrl || "").trim().replace(/\/+$/, "");
  for (const btn of dom.enginePresets.querySelectorAll(".engine-preset-pill")) {
    const isMatch =
      btn.dataset.presetId === getState().engine.presetId ||
      (currentUrl && btn.dataset.baseUrl === currentUrl);
    btn.classList.toggle("is-active", Boolean(isMatch));
    btn.setAttribute("aria-pressed", String(Boolean(isMatch)));
  }
}

function renderLocalWeightCommands() {
  if (!dom.engineLocalCommands || !dom.engineHfInput) return;
  const cmds = buildLocalWeightCommands(dom.engineHfInput.value);
  dom.engineLocalCommands.innerHTML = "";
  dom.engineLocalCommands.appendChild(
    buildCommandCard({
      label: cmds.mode === "local" ? "llama-server (Local GGUF)" : "llama-server (Hugging Face)",
      code: cmds.llamaServerCmd,
    })
  );
  dom.engineLocalCommands.appendChild(
    buildCommandCard({
      label: "Ollama (Hugging Face)",
      code: cmds.mode === "hf" && cmds.ollamaCmd ? cmds.ollamaCmd : "",
      muted: !(cmds.mode === "hf" && cmds.ollamaCmd),
    })
  );
}

function renderDiscoveredServers(servers = getState().discoveredLocalServers || []) {
  if (!dom.engineDiscoveredList) return;
  dom.engineDiscoveredList.innerHTML = "";
  if (!servers.length) {
    dom.engineDiscoveredList.hidden = true;
    return;
  }
  dom.engineDiscoveredList.hidden = false;
  for (const srv of servers) {
    const label = `Use Detected: ${srv.modelId || "Local Model"} (${srv.baseUrl})`;
    const btn = el("button", "discovered-server-btn", label);
    btn.type = "button";
    btn.addEventListener("click", () => {
      const state = getState();
      state.localServer = srv;
      setActiveBrain("local");
      setEngineStatus("connected");
      showToast(`Switched to ${srv.modelId || srv.baseUrl}.`, "success");
    });
    dom.engineDiscoveredList.appendChild(btn);
  }
}

async function handleExplicitScanLocalServers() {
  if (!dom.engineScanLocalBtn) return;
  dom.engineScanLocalBtn.disabled = true;
  dom.engineScanLocalBtn.textContent = "Scanning…";
  try {
    const servers = await discoverLocalServers({ timeoutMs: 900 });
    const state = getState();
    state.discoveredLocalServers = Array.isArray(servers) ? servers : [];
    if (state.discoveredLocalServers.length > 0 && !state.localServer) {
      state.localServer = state.discoveredLocalServers[0];
    }
    renderDiscoveredServers(state.discoveredLocalServers);
    emit("local-servers-discovered", state.discoveredLocalServers);
    if (state.discoveredLocalServers.length > 0) {
      showToast(`Found ${state.discoveredLocalServers.length} local server(s).`, "success");
    } else {
      showToast("No local servers detected on ports 8080, 11434, or 1234.", "info");
    }
  } finally {
    dom.engineScanLocalBtn.disabled = false;
    dom.engineScanLocalBtn.textContent = "Scan Local Servers";
  }
}

async function handleEngineFetchModels() {
  if (!dom.engineFetchModelsBtn) return;
  const { engine } = getState();
  engine.baseUrl = dom.engineUrlInput.value.trim();
  engine.apiKey = dom.engineKeyInput.value;
  persistEngineConfig();

  dom.engineFetchModelsBtn.disabled = true;
  renderBox(dom.engineResultBox, { kind: "loading", title: "Fetching models…", message: `Querying ${engine.baseUrl || "server"}/models` });
  try {
    const res = await fetchModels({ baseUrl: engine.baseUrl, apiKey: engine.apiKey });
    if (res.ok) {
      populateModelsDatalist(res.models);
      if (!dom.engineModelInput.value.trim() && res.models.length > 0) {
        dom.engineModelInput.value = res.models[0].id;
        engine.modelId = res.models[0].id;
        persistEngineConfig();
      }
      setEngineStatus("connected");
      renderBox(dom.engineResultBox, {
        kind: "success",
        title: `Models loaded (${res.latencyMs} ms)`,
        message: `Found ${res.models.length} model${res.models.length === 1 ? "" : "s"}.`,
      });
    } else {
      setEngineStatus("unreachable");
      renderBox(dom.engineResultBox, {
        kind: "error",
        title: res.error || "Could not fetch models",
        message: res.hint || "Check the Server URL and make sure the server is running.",
        hint: res.hint,
      });
    }
  } finally {
    dom.engineFetchModelsBtn.disabled = false;
  }
}

async function handleEngineTestConnection() {
  if (!dom.engineTestBtn) return;
  const { engine } = getState();
  engine.baseUrl = dom.engineUrlInput.value.trim();
  engine.apiKey = dom.engineKeyInput.value;
  persistEngineConfig();

  dom.engineTestBtn.disabled = true;
  renderBox(dom.engineResultBox, { kind: "loading", title: "Testing connection…", message: `Checking ${engine.baseUrl || "server"}` });
  try {
    const res = await testConnection({ baseUrl: engine.baseUrl, apiKey: engine.apiKey });
    if (res.ok) {
      populateModelsDatalist(res.models);
      if (!dom.engineModelInput.value.trim() && res.models.length > 0) {
        dom.engineModelInput.value = res.models[0].id;
        engine.modelId = res.models[0].id;
        persistEngineConfig();
      }
      setEngineStatus("connected");
      renderBox(dom.engineResultBox, { kind: "success", title: `Connected · ${res.latencyMs} ms`, message: res.message });
    } else {
      setEngineStatus("unreachable");
      renderBox(dom.engineResultBox, {
        kind: "error",
        title: `Unreachable (${res.message})`,
        message: res.hint || "Check the Server URL, API key, or CORS settings.",
        hint: res.hint,
      });
    }
  } finally {
    dom.engineTestBtn.disabled = false;
  }
}

async function handleEnginePingChat() {
  if (!dom.enginePingChatBtn) return;
  const { engine } = getState();
  engine.baseUrl = dom.engineUrlInput.value.trim();
  engine.apiKey = dom.engineKeyInput.value;
  engine.modelId = dom.engineModelInput.value.trim();
  persistEngineConfig();

  dom.enginePingChatBtn.disabled = true;
  renderBox(dom.engineResultBox, { kind: "loading", title: "Pinging chat endpoint…", message: `Sending minimal probe to ${engine.baseUrl || "server"}/chat/completions` });
  try {
    const res = await pingChat({ baseUrl: engine.baseUrl, apiKey: engine.apiKey, modelId: engine.modelId });
    if (res.ok) {
      setEngineStatus("connected");
      renderBox(dom.engineResultBox, { kind: "success", title: `Chat Ready · ${res.latencyMs} ms`, message: res.message });
    } else {
      setEngineStatus("unreachable");
      renderBox(dom.engineResultBox, {
        kind: "error",
        title: `Ping Chat failed (${res.message})`,
        message: res.hint || "Verify the Server URL, model ID, and API key.",
        hint: res.hint,
      });
    }
  } finally {
    dom.enginePingChatBtn.disabled = false;
  }
}

export function syncBrainSelectorUI() {
  const { brain } = getState();
  for (const btn of dom.brainOptions || []) {
    btn.setAttribute("aria-checked", String(btn.dataset.brain === brain));
  }
  syncTopbarEnginePill();
}

export function setActiveBrain(brain) {
  const state = getState();
  const safe = VALID_BRAINS.includes(brain) ? brain : "auto";
  state.brain = safe;
  saveActiveBrain(safe);
  syncBrainSelectorUI();
  emit("brain-changed", safe);
}

export function initEngineDrawer() {
  dom.engineBtn = document.getElementById("engine-btn");
  dom.engineBtnLabel = document.getElementById("engine-btn-label");
  dom.engineStatusDot = document.getElementById("engine-status-dot");
  dom.engineDrawer = document.getElementById("engine-drawer");
  dom.engineCloseBtn = document.getElementById("engine-close-btn");
  dom.engineStatusPill = document.getElementById("engine-status-pill");
  dom.engineNativeBadge = document.getElementById("engine-native-badge");
  dom.brainOptions = Array.from(document.querySelectorAll("#brain-selector [data-brain]"));
  dom.engineTabs = Array.from(document.querySelectorAll("[data-engine-tab]"));
  dom.enginePanels = {
    online: document.getElementById("engine-panel-online"),
    offline: document.getElementById("engine-panel-offline"),
    advanced: document.getElementById("engine-panel-advanced"),
  };

  // Online (Puter.js)
  dom.puterSigninBtn = document.getElementById("puter-signin-btn");
  dom.puterSignoutBtn = document.getElementById("puter-signout-btn");
  dom.puterUserBadge = document.getElementById("puter-user-badge");
  dom.puterHealthBadge = document.getElementById("puter-health-badge");
  dom.puterResetCbBtn = document.getElementById("puter-reset-cb-btn");
  dom.puterModelSelect = document.getElementById("puter-model-select");
  dom.puterRefreshModelsBtn = document.getElementById("puter-refresh-models-btn");
  dom.puterTestBtn = document.getElementById("puter-test-btn");
  dom.puterResultBox = document.getElementById("puter-result-box");

  // Online (OpenRouter Free + Failover Order Strip)
  dom.failoverOrderChain = document.getElementById("failover-order-chain");
  dom.openRouterHealthBadge = document.getElementById("openrouter-health-badge");
  dom.openRouterResetCbBtn = document.getElementById("openrouter-reset-cb-btn");
  dom.openRouterUserBadge = document.getElementById("openrouter-user-badge");
  dom.openRouterSigninBtn = document.getElementById("openrouter-signin-btn");
  dom.openRouterSignoutBtn = document.getElementById("openrouter-signout-btn");
  dom.openRouterModelInput = document.getElementById("openrouter-model-input");
  dom.openRouterManualDetails = document.getElementById("openrouter-manual-key-details");
  dom.openRouterKeyInput = document.getElementById("openrouter-key-input");
  dom.openRouterRememberKey = document.getElementById("openrouter-remember-key");
  dom.openRouterSaveKeyBtn = document.getElementById("openrouter-save-key-btn");
  dom.openRouterResultBox = document.getElementById("openrouter-result-box");

  // Offline (Gemma 4)
  dom.offlineHwBadge = document.getElementById("offline-hw-badge");
  dom.offlineIsolationWarning = document.getElementById("offline-isolation-warning");
  dom.offlineModelCards = document.getElementById("offline-model-cards");
  dom.offlineProgressWrap = document.getElementById("offline-progress-wrap");
  dom.offlineProgressTrack = document.getElementById("offline-progress-track");
  dom.offlineProgressBar = document.getElementById("offline-progress-bar");
  dom.offlineProgressLabel = document.getElementById("offline-progress-label");
  dom.offlineCancelBtn = document.getElementById("offline-cancel-btn");
  dom.offlineImportInput = document.getElementById("offline-import-input");
  dom.offlineImportBtn = document.getElementById("offline-import-btn");
  dom.offlineImportModelSelect = document.getElementById("offline-import-model-select");
  dom.offlineResultBox = document.getElementById("offline-result-box");

  // Native Desktop launch
  dom.engineNativeAiCard = document.getElementById("engine-native-ai-card");
  dom.managedLlamaBins = document.getElementById("managed-llama-bins");
  dom.managedLlamaModelInput = document.getElementById("managed-llama-model-input");
  dom.managedLlamaBrowseBtn = document.getElementById("managed-llama-browse-btn");
  dom.managedLitertStartBtn = document.getElementById("managed-litert-start-btn");
  dom.managedLlamaStartBtn = document.getElementById("managed-llama-start-btn");
  dom.managedLlamaStopBtn = document.getElementById("managed-llama-stop-btn");
  dom.managedLlamaStatus = document.getElementById("managed-llama-status");
  dom.managedLlamaLogs = document.getElementById("managed-llama-logs");

  // Advanced
  dom.engineScanLocalBtn = document.getElementById("engine-scan-local-btn");
  dom.engineDiscoveredList = document.getElementById("engine-discovered-list");
  dom.enginePresets = document.getElementById("engine-presets");
  dom.engineUrlInput = document.getElementById("engine-url-input");
  dom.engineKeyInput = document.getElementById("engine-key-input");
  dom.engineKeyToggle = document.getElementById("engine-key-toggle");
  dom.engineRememberKey = document.getElementById("engine-remember-key");
  dom.engineFetchModelsBtn = document.getElementById("engine-fetch-models-btn");
  dom.engineModelInput = document.getElementById("engine-model-input");
  dom.engineModelsDatalist = document.getElementById("engine-models-datalist");
  dom.engineTestBtn = document.getElementById("engine-test-btn");
  dom.enginePingChatBtn = document.getElementById("engine-ping-chat-btn");
  dom.engineResultBox = document.getElementById("engine-result-box");
  dom.engineHfInput = document.getElementById("engine-hf-input");
  dom.engineLocalCommands = document.getElementById("engine-local-commands");
  dom.engineConnect8080Btn = document.getElementById("engine-connect-8080-btn");

  if (!dom.engineDrawer || !dom.engineBtn) return;

  const state = getState();
  state.brain = loadActiveBrain();
  state.isOnline = typeof navigator !== "undefined" ? navigator.onLine !== false : true;

  if (dom.engineNativeBadge) {
    dom.engineNativeBadge.hidden = !isNative;
    if (isNative) dom.engineNativeBadge.dataset.platform = platform;
  }
  if (dom.engineNativeAiCard) dom.engineNativeAiCard.hidden = !isNative;

  // Seed curated Puter models & local OpenRouter config without network call.
  state.puter.model = state.puter.model || DEFAULT_PUTER_MODEL;
  populatePuterModels(CURATED_PUTER_MODELS);
  const orCfg = loadOpenRouterConfig();
  state.openrouter = {
    ...state.openrouter,
    connected: Boolean(orCfg?.apiKey),
    apiKey: orCfg?.apiKey || "",
    model: orCfg?.modelId || OPENROUTER_DEFAULT_MODEL,
    remember: Boolean(orCfg?.remember),
  };
  syncPuterUI();
  syncOpenRouterUI();
  syncBrainSelectorUI();
  syncEngineHealthUI();

  for (const btn of dom.brainOptions) {
    btn.addEventListener("click", () => setActiveBrain(btn.dataset.brain));
  }

  subscribe("brain-changed", () => {
    syncBrainSelectorUI();
    syncPuterUI();
    syncEngineHealthUI();
  });
  subscribe("engine-config-changed", () => {
    syncEngineHealthUI();
  });
  subscribe("network-changed", () => {
    syncTopbarEnginePill();
    syncEngineHealthUI();
    emit("brain-changed", state.brain);
  });
  subscribe("local-servers-discovered", (servers) => renderDiscoveredServers(servers));
  renderDiscoveredServers();

  // Online tab listeners (signInWithPuter invoked directly in click handler!)
  dom.puterSigninBtn?.addEventListener("click", handlePuterSignInDirect);
  dom.puterSignoutBtn?.addEventListener("click", handlePuterSignOut);
  dom.puterRefreshModelsBtn?.addEventListener("click", handlePuterRefreshModels);
  dom.puterTestBtn?.addEventListener("click", handlePuterTestChat);
  dom.puterResetCbBtn?.addEventListener("click", () => handleResetCircuitBreaker("puter", "Puter"));
  dom.puterModelSelect?.addEventListener("change", () => {
    state.puter.model = dom.puterModelSelect.value || DEFAULT_PUTER_MODEL;
    syncTopbarEnginePill();
    emit("brain-changed", state.brain);
  });

  // OpenRouter Free listeners
  dom.openRouterSigninBtn?.addEventListener("click", handleOpenRouterSignIn);
  dom.openRouterSignoutBtn?.addEventListener("click", handleOpenRouterSignOut);
  dom.openRouterSaveKeyBtn?.addEventListener("click", handleOpenRouterSaveKey);
  dom.openRouterResetCbBtn?.addEventListener("click", () => handleResetCircuitBreaker("openrouter", "OpenRouter Free"));
  dom.openRouterModelInput?.addEventListener("change", () => {
    const modelId = (dom.openRouterModelInput.value || "").trim() || OPENROUTER_DEFAULT_MODEL;
    dom.openRouterModelInput.value = modelId;
    state.openrouter.model = modelId;
    if (state.openrouter.apiKey) {
      saveOpenRouterKey(state.openrouter.apiKey, {
        remember: Boolean(state.openrouter.remember),
        modelId,
      });
    }
    syncTopbarEnginePill();
    emit("brain-changed", state.brain);
  });

  // Offline tab listeners
  dom.offlineCancelBtn?.addEventListener("click", () => {
    if (activeTransferAbort) activeTransferAbort.abort();
  });
  dom.offlineImportBtn?.addEventListener("click", () => {
    if (dom.offlineImportInput) {
      dom.offlineImportInput.value = "";
      dom.offlineImportInput.click();
    }
  });
  dom.offlineImportInput?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) handleImportLitertlmFile(file);
  });

  // Native Desktop backend listeners
  if (isNative) {
    detectLocalAiBinaries().then((bins) => renderManagedBins(bins)).catch(() => {});
    dom.managedLlamaBrowseBtn?.addEventListener("click", async () => {
      try {
        const picked = await openFile({ name: "Local Model", extensions: ["gguf", "litertlm"] });
        if (picked && dom.managedLlamaModelInput) {
          dom.managedLlamaModelInput.value = picked.path || picked.name || "";
        }
      } catch {
        showToast("Unable to open file picker.", "error");
      }
    });
    dom.managedLitertStartBtn?.addEventListener("click", () => handleStartManagedBackend("litert-lm"));
    dom.managedLlamaStartBtn?.addEventListener("click", () => handleStartManagedBackend("llama-server"));
    dom.managedLlamaStopBtn?.addEventListener("click", handleStopManagedLlama);
  }

  // Advanced tab listeners
  dom.engineScanLocalBtn?.addEventListener("click", handleExplicitScanLocalServers);

  if (dom.enginePresets) {
    dom.enginePresets.innerHTML = "";
    for (const preset of AI_PRESETS) {
      const pill = el("button", "engine-preset-pill", preset.label);
      pill.type = "button";
      pill.dataset.presetId = preset.id;
      pill.dataset.baseUrl = preset.baseUrl;
      pill.title = preset.note || preset.baseUrl;
      pill.addEventListener("click", () => {
        state.engine.presetId = preset.id;
        state.engine.baseUrl = preset.baseUrl;
        dom.engineUrlInput.value = preset.baseUrl;
        syncPresetHighlights();
        persistEngineConfig();
      });
      dom.enginePresets.appendChild(pill);
    }
  }

  const savedCfg = loadEngineConfig();
  state.engine.presetId = savedCfg.presetId || "";
  state.engine.baseUrl = savedCfg.baseUrl || "";
  state.engine.modelId = savedCfg.modelId || "";
  state.engine.apiKey = savedCfg.apiKey || "";
  state.engine.rememberKey = Boolean(savedCfg.rememberKey);

  if (dom.engineUrlInput) dom.engineUrlInput.value = state.engine.baseUrl;
  if (dom.engineModelInput) dom.engineModelInput.value = state.engine.modelId;
  if (dom.engineKeyInput) dom.engineKeyInput.value = state.engine.apiKey;
  if (dom.engineRememberKey) dom.engineRememberKey.checked = state.engine.rememberKey;
  syncPresetHighlights();
  syncTopbarEnginePill();

  dom.engineBtn.addEventListener("click", () => openEngineDrawer());
  dom.engineCloseBtn?.addEventListener("click", () => dom.engineDrawer.close());

  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dom.engineDrawer.addEventListener("pointerdown", (e) => { pressedOutside = isOutside(e, dom.engineDrawer); });
    dom.engineDrawer.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e, dom.engineDrawer)) dom.engineDrawer.close();
    });
  }
  dom.engineDrawer.addEventListener("close", () => { dom.engineDrawer.returnValue = ""; });

  dom.engineTabs.forEach((tab, idx) => {
    tab.addEventListener("click", () => setEngineTab(tab.dataset.engineTab));
    tab.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : -1) + dom.engineTabs.length) % dom.engineTabs.length;
        const nextTab = dom.engineTabs[nextIdx];
        setEngineTab(nextTab.dataset.engineTab);
        nextTab.focus();
      }
    });
  });

  dom.engineUrlInput?.addEventListener("input", () => {
    const val = dom.engineUrlInput.value;
    state.engine.baseUrl = val;
    const matched = AI_PRESETS.find((p) => p.baseUrl === val.trim().replace(/\/+$/, ""));
    state.engine.presetId = matched ? matched.id : "";
    syncPresetHighlights();
    persistEngineConfig();
  });
  dom.engineModelInput?.addEventListener("input", () => {
    state.engine.modelId = dom.engineModelInput.value;
    persistEngineConfig();
  });
  dom.engineKeyInput?.addEventListener("input", () => {
    state.engine.apiKey = dom.engineKeyInput.value;
    persistEngineConfig();
  });
  dom.engineRememberKey?.addEventListener("change", () => {
    state.engine.rememberKey = dom.engineRememberKey.checked;
    persistEngineConfig();
  });
  dom.engineKeyToggle?.addEventListener("click", () => {
    const showing = dom.engineKeyInput.type === "text";
    dom.engineKeyInput.type = showing ? "password" : "text";
    dom.engineKeyToggle.setAttribute("aria-pressed", String(!showing));
    dom.engineKeyToggle.setAttribute("aria-label", showing ? "Show API key" : "Hide API key");
    const openIcon = dom.engineKeyToggle.querySelector(".icon-eye-open");
    const closedIcon = dom.engineKeyToggle.querySelector(".icon-eye-closed");
    if (openIcon) openIcon.hidden = !showing;
    if (closedIcon) closedIcon.hidden = showing;
  });

  dom.engineFetchModelsBtn?.addEventListener("click", handleEngineFetchModels);
  dom.engineTestBtn?.addEventListener("click", handleEngineTestConnection);
  dom.enginePingChatBtn?.addEventListener("click", handleEnginePingChat);

  renderLocalWeightCommands();
  dom.engineHfInput?.addEventListener("input", renderLocalWeightCommands);

  dom.engineConnect8080Btn?.addEventListener("click", () => {
    const targetUrl = "http://127.0.0.1:8080/v1";
    setEngineTab("advanced");
    state.engine.presetId = "llama-server";
    state.engine.baseUrl = targetUrl;
    dom.engineUrlInput.value = targetUrl;
    syncPresetHighlights();
    persistEngineConfig();
    handleEngineTestConnection();
  });

  // Boot auto-restore guard: ONLY loads js.puter.com when online AND prior session flag set.
  maybeAutoRestorePuterOnBoot();
}
