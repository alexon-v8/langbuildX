/**
 * langbuildX — Engine Settings Slide-Over Drawer
 * 6 Quick Presets, API key eye toggle & sessionStorage/localStorage isolation,
 * Fetch Models, Test Connection, Ping Chat, Native Mode badge, and local
 * HF / .gguf command cards with Copy buttons.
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
import { loadActiveBrain, saveActiveBrain } from "../ai-router.js";
import {
  isNative,
  platform,
  openFile,
  detectLocalAiBinaries,
  startManagedLlama,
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

export function isAiEngineConfigured() {
  const { engine } = getState();
  return Boolean(
    engine.baseUrl &&
    engine.baseUrl.trim() &&
    engine.modelId &&
    engine.modelId.trim()
  );
}

export function setEngineStatus(status) {
  const state = getState();
  const safeStatus = ENGINE_STATUS_LABELS[status] ? status : "offline";
  state.engine.status = safeStatus;
  if (dom.engineStatusDot) {
    dom.engineStatusDot.dataset.status = safeStatus;
  }
  if (dom.engineStatusPill) {
    dom.engineStatusPill.dataset.status = safeStatus;
    dom.engineStatusPill.textContent = ENGINE_STATUS_LABELS[safeStatus];
  }
}

export function openEngineDrawer() {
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
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
  } catch {
    // Ignore copy failures in restricted contexts
  }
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

function extractCommandFromHint(hint = "") {
  if (!hint) return "";
  if (hint.includes("OLLAMA_ORIGINS=* ollama serve")) {
    return "OLLAMA_ORIGINS=* ollama serve";
  }
  return "";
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
  card.appendChild(
    el("pre", "engine-cmd-code", code || "Not applicable for local .gguf file paths.")
  );
  return card;
}

function renderEngineResult({ kind = "loading", title = "", message = "", hint = "", command = "" } = {}) {
  if (!dom.engineResultBox) return;
  dom.engineResultBox.hidden = false;
  dom.engineResultBox.dataset.kind = kind;
  dom.engineResultBox.innerHTML = "";

  const isCorsTip = (text) => /OLLAMA_ORIGINS|\bCORS\b/i.test(String(text || ""));
  const nativeHint = "Make sure Ollama or llama-server is running locally on that port.";

  let displayMessage = message;
  let displayHint = hint;
  let cmdText = command || extractCommandFromHint(hint);

  if (isNative) {
    if (isCorsTip(displayMessage)) displayMessage = nativeHint;
    if (isCorsTip(displayHint)) displayHint = nativeHint;
    if (isCorsTip(cmdText)) cmdText = "";
  }

  if (title) {
    dom.engineResultBox.appendChild(el("p", "engine-result-title", title));
  }
  if (displayMessage) {
    dom.engineResultBox.appendChild(el("p", "engine-result-msg", displayMessage));
  }
  if (displayHint && (!isNative || displayHint !== displayMessage)) {
    dom.engineResultBox.appendChild(el("p", "engine-result-tip", displayHint));
  }

  if (cmdText) {
    dom.engineResultBox.appendChild(
      buildCommandCard({ label: "Quick Fix Command", code: cmdText })
    );
  }
}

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

function setEngineTab(tabId) {
  for (const tab of dom.engineTabs) {
    tab.setAttribute("aria-selected", String(tab.dataset.engineTab === tabId));
  }
  for (const [key, panel] of Object.entries(dom.enginePanels)) {
    if (panel) panel.hidden = key !== tabId;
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

  if (cmds.mode === "hf" && cmds.ollamaCmd) {
    dom.engineLocalCommands.appendChild(
      buildCommandCard({
        label: "Ollama (Hugging Face)",
        code: cmds.ollamaCmd,
      })
    );
  } else {
    dom.engineLocalCommands.appendChild(
      buildCommandCard({
        label: "Ollama (Hugging Face)",
        code: "",
        muted: true,
      })
    );
  }
}

async function handleEngineFetchModels() {
  if (!dom.engineFetchModelsBtn) return;
  const { engine } = getState();
  const baseUrl = dom.engineUrlInput.value.trim();
  const apiKey = dom.engineKeyInput.value;
  engine.baseUrl = baseUrl;
  engine.apiKey = apiKey;
  persistEngineConfig();

  dom.engineFetchModelsBtn.disabled = true;
  renderEngineResult({
    kind: "loading",
    title: "Fetching models…",
    message: `Querying ${baseUrl || "server"}/models`,
  });

  try {
    const res = await fetchModels({ baseUrl, apiKey });
    if (res.ok) {
      populateModelsDatalist(res.models);
      if (!dom.engineModelInput.value.trim() && res.models.length > 0) {
        dom.engineModelInput.value = res.models[0].id;
        engine.modelId = res.models[0].id;
        persistEngineConfig();
      }
      setEngineStatus("connected");
      renderEngineResult({
        kind: "success",
        title: `Models loaded (${res.latencyMs} ms)`,
        message: `Found ${res.models.length} model${res.models.length === 1 ? "" : "s"}. Click the Model ID box to pick one.`,
      });
    } else {
      setEngineStatus("unreachable");
      renderEngineResult({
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
  const baseUrl = dom.engineUrlInput.value.trim();
  const apiKey = dom.engineKeyInput.value;
  engine.baseUrl = baseUrl;
  engine.apiKey = apiKey;
  persistEngineConfig();

  dom.engineTestBtn.disabled = true;
  renderEngineResult({
    kind: "loading",
    title: "Testing connection…",
    message: `Checking ${baseUrl || "server"}`,
  });

  try {
    const res = await testConnection({ baseUrl, apiKey });
    if (res.ok) {
      populateModelsDatalist(res.models);
      if (!dom.engineModelInput.value.trim() && res.models.length > 0) {
        dom.engineModelInput.value = res.models[0].id;
        engine.modelId = res.models[0].id;
        persistEngineConfig();
      }
      setEngineStatus("connected");
      renderEngineResult({
        kind: "success",
        title: `Connected · ${res.latencyMs} ms`,
        message: res.message,
      });
    } else {
      setEngineStatus("unreachable");
      renderEngineResult({
        kind: "error",
        title: `Unreachable (${res.message})`,
        message:
          res.hint ||
          (isNative
            ? "Make sure Ollama or llama-server is running locally on that port."
            : "Check the Server URL, API key, or CORS settings."),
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
  const baseUrl = dom.engineUrlInput.value.trim();
  const apiKey = dom.engineKeyInput.value;
  const modelId = dom.engineModelInput.value.trim();
  engine.baseUrl = baseUrl;
  engine.apiKey = apiKey;
  engine.modelId = modelId;
  persistEngineConfig();

  dom.enginePingChatBtn.disabled = true;
  renderEngineResult({
    kind: "loading",
    title: "Pinging chat endpoint…",
    message: `Sending minimal probe to ${baseUrl || "server"}/chat/completions`,
  });

  try {
    const res = await pingChat({ baseUrl, apiKey, modelId });
    if (res.ok) {
      setEngineStatus("connected");
      renderEngineResult({
        kind: "success",
        title: `Chat Ready · ${res.latencyMs} ms`,
        message: res.message,
      });
    } else {
      setEngineStatus("unreachable");
      renderEngineResult({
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

let managedPollTimer = null;

function stopManagedPoll() {
  if (managedPollTimer) {
    clearInterval(managedPollTimer);
    managedPollTimer = null;
  }
}

export function syncBrainSelectorUI() {
  const { brain } = getState();
  for (const btn of dom.brainOptions || []) {
    btn.setAttribute("aria-checked", String(btn.dataset.brain === brain));
  }
}

export function setActiveBrain(brain) {
  const state = getState();
  const safe = brain === "local" || brain === "custom" ? brain : "builtin";
  state.brain = safe;
  saveActiveBrain(safe);
  syncBrainSelectorUI();
  emit("brain-changed", safe);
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

function setManagedStatus(text, kind = "idle") {
  if (!dom.managedLlamaStatus) return;
  dom.managedLlamaStatus.textContent = text;
  dom.managedLlamaStatus.dataset.state = kind;
}

function renderManagedBins(bins) {
  if (!dom.managedLlamaBins) return;
  dom.managedLlamaBins.innerHTML = "";
  const items = [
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
        setActiveBrain("local");
        showToast(`Local Neural AI is ready (${modelId})!`, "success");
      } else if (attempts >= 45) {
        stopManagedPoll();
        setManagedStatus("Still loading — check logs", "idle");
      }
    } catch {
      if (attempts >= 45) stopManagedPoll();
    }
  }, 1500);
}

async function handleStartManagedLlama() {
  const raw = dom.managedLlamaModelInput?.value.trim() || "ggml-org/gemma-4-E2B-GGUF";
  const isGgufFile = /\.gguf$/i.test(raw) && !/^https?:\/\//i.test(raw);
  const args = isGgufFile
    ? ["-m", raw, "--port", "8080", "-c", "4096", "-ngl", "0"]
    : ["-hf", raw, "--port", "8080", "-c", "4096", "-ngl", "0"];

  if (dom.managedLlamaStartBtn) dom.managedLlamaStartBtn.disabled = true;
  if (dom.managedLlamaStopBtn) dom.managedLlamaStopBtn.disabled = false;
  setManagedStatus("Starting llama-server…", "idle");
  updateManagedLogs([`Launching llama-server ${args.join(" ")}`]);

  const res = await startManagedLlama(args);
  if (res?.error) {
    setManagedStatus(res.error, "error");
    if (dom.managedLlamaStartBtn) dom.managedLlamaStartBtn.disabled = false;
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
  if (dom.managedLlamaStopBtn) dom.managedLlamaStopBtn.disabled = true;
  setManagedStatus(res?.stopped ? "Stopped" : "Idle", "idle");
  showToast("Local Neural AI stopped.", "info");
}

export function initEngineDrawer() {
  dom.engineBtn = document.getElementById("engine-btn");
  dom.engineStatusDot = document.getElementById("engine-status-dot");
  dom.engineDrawer = document.getElementById("engine-drawer");
  dom.engineCloseBtn = document.getElementById("engine-close-btn");
  dom.engineStatusPill = document.getElementById("engine-status-pill");
  dom.engineNativeBadge = document.getElementById("engine-native-badge");
  dom.brainOptions = Array.from(document.querySelectorAll("#brain-selector [data-brain]"));
  dom.engineNativeAiCard = document.getElementById("engine-native-ai-card");
  dom.engineWebLocalNote = document.getElementById("engine-web-local-note");
  dom.engineDiscoveredList = document.getElementById("engine-discovered-list");
  dom.managedLlamaBins = document.getElementById("managed-llama-bins");
  dom.managedLlamaModelInput = document.getElementById("managed-llama-model-input");
  dom.managedLlamaBrowseBtn = document.getElementById("managed-llama-browse-btn");
  dom.managedLlamaStartBtn = document.getElementById("managed-llama-start-btn");
  dom.managedLlamaStopBtn = document.getElementById("managed-llama-stop-btn");
  dom.managedLlamaStatus = document.getElementById("managed-llama-status");
  dom.managedLlamaLogs = document.getElementById("managed-llama-logs");
  dom.engineTabs = Array.from(document.querySelectorAll("[data-engine-tab]"));
  dom.enginePanels = {
    link: document.getElementById("engine-panel-link"),
    local: document.getElementById("engine-panel-local"),
  };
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

  if (dom.engineNativeBadge) {
    dom.engineNativeBadge.hidden = !isNative;
    if (isNative) dom.engineNativeBadge.dataset.platform = platform;
  }
  if (dom.engineNativeAiCard) dom.engineNativeAiCard.hidden = !isNative;
  if (dom.engineWebLocalNote) dom.engineWebLocalNote.hidden = isNative;

  const state = getState();
  state.brain = loadActiveBrain();
  syncBrainSelectorUI();

  for (const btn of dom.brainOptions) {
    btn.addEventListener("click", () => {
      setActiveBrain(btn.dataset.brain);
      if (btn.dataset.brain === "local" && state.discoveredLocalServers?.length && !state.localServer) {
        state.localServer = state.discoveredLocalServers[0];
        emit("brain-changed", "local");
      }
    });
  }

  subscribe("brain-changed", syncBrainSelectorUI);
  subscribe("local-servers-discovered", (servers) => renderDiscoveredServers(servers));
  renderDiscoveredServers();

  if (isNative) {
    detectLocalAiBinaries()
      .then((bins) => renderManagedBins(bins))
      .catch(() => {});
    dom.managedLlamaBrowseBtn?.addEventListener("click", async () => {
      try {
        const picked = await openFile({ name: "GGUF Model", extensions: ["gguf"] });
        if (picked && dom.managedLlamaModelInput) {
          dom.managedLlamaModelInput.value = picked.path || picked.name || "";
        }
      } catch {
        showToast("Unable to open file picker.", "error");
      }
    });
    dom.managedLlamaStartBtn?.addEventListener("click", handleStartManagedLlama);
    dom.managedLlamaStopBtn?.addEventListener("click", handleStopManagedLlama);
  }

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

  const savedCfg = loadEngineConfig();
  state.engine.presetId = savedCfg.presetId || "";
  state.engine.baseUrl = savedCfg.baseUrl || "";
  state.engine.modelId = savedCfg.modelId || "";
  state.engine.apiKey = savedCfg.apiKey || "";
  state.engine.rememberKey = Boolean(savedCfg.rememberKey);

  dom.engineUrlInput.value = state.engine.baseUrl;
  dom.engineModelInput.value = state.engine.modelId;
  dom.engineKeyInput.value = state.engine.apiKey;
  dom.engineRememberKey.checked = state.engine.rememberKey;
  syncPresetHighlights();
  setEngineStatus("offline");

  dom.engineBtn.addEventListener("click", openEngineDrawer);
  dom.engineCloseBtn.addEventListener("click", () => dom.engineDrawer.close());

  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dom.engineDrawer.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutside(e, dom.engineDrawer);
    });
    dom.engineDrawer.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e, dom.engineDrawer)) {
        dom.engineDrawer.close();
      }
    });
  }

  dom.engineDrawer.addEventListener("close", () => {
    dom.engineDrawer.returnValue = "";
  });

  dom.engineTabs.forEach((tab, idx) => {
    tab.addEventListener("click", () => setEngineTab(tab.dataset.engineTab));
    tab.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const nextIdx =
          (idx + (e.key === "ArrowRight" ? 1 : -1) + dom.engineTabs.length) % dom.engineTabs.length;
        const nextTab = dom.engineTabs[nextIdx];
        setEngineTab(nextTab.dataset.engineTab);
        nextTab.focus();
      }
    });
  });

  dom.engineUrlInput.addEventListener("input", () => {
    const val = dom.engineUrlInput.value;
    state.engine.baseUrl = val;
    const matched = AI_PRESETS.find((p) => p.baseUrl === val.trim().replace(/\/+$/, ""));
    state.engine.presetId = matched ? matched.id : "";
    syncPresetHighlights();
    persistEngineConfig();
  });

  dom.engineModelInput.addEventListener("input", () => {
    state.engine.modelId = dom.engineModelInput.value;
    persistEngineConfig();
  });

  dom.engineKeyInput.addEventListener("input", () => {
    state.engine.apiKey = dom.engineKeyInput.value;
    persistEngineConfig();
  });

  dom.engineRememberKey.addEventListener("change", () => {
    state.engine.rememberKey = dom.engineRememberKey.checked;
    persistEngineConfig();
  });

  dom.engineKeyToggle.addEventListener("click", () => {
    const showing = dom.engineKeyInput.type === "text";
    dom.engineKeyInput.type = showing ? "password" : "text";
    dom.engineKeyToggle.setAttribute("aria-pressed", String(!showing));
    dom.engineKeyToggle.setAttribute("aria-label", showing ? "Show API key" : "Hide API key");
    const openIcon = dom.engineKeyToggle.querySelector(".icon-eye-open");
    const closedIcon = dom.engineKeyToggle.querySelector(".icon-eye-closed");
    if (openIcon) openIcon.hidden = !showing;
    if (closedIcon) closedIcon.hidden = showing;
  });

  dom.engineFetchModelsBtn.addEventListener("click", handleEngineFetchModels);
  dom.engineTestBtn.addEventListener("click", handleEngineTestConnection);
  dom.enginePingChatBtn.addEventListener("click", handleEnginePingChat);

  renderLocalWeightCommands();
  dom.engineHfInput.addEventListener("input", renderLocalWeightCommands);

  dom.engineConnect8080Btn.addEventListener("click", () => {
    const targetUrl = "http://127.0.0.1:8080/v1";
    setEngineTab("link");
    state.engine.presetId = "llama-server";
    state.engine.baseUrl = targetUrl;
    dom.engineUrlInput.value = targetUrl;
    syncPresetHighlights();
    persistEngineConfig();
    handleEngineTestConnection();
  });
}
