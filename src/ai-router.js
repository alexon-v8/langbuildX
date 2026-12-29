/**
 * langbuildX — Dual-Mode Auto-Switching AI Router (v2)
 * Zero-dependency ES2022 module.
 *
 * Routing modes:
 *   - "auto"          — Online Puter.js when signed in; Offline Gemma 4 when offline;
 *                       falls back to Local Server, Custom API, or "none".
 *   - "puter"         — Explicit Online Puter.js (graceful offline fallback if offline).
 *   - "gemma-offline" — Explicit Offline Gemma 4 (E2B / E4B via LiteRT-LM / OPFS / native).
 *   - "local"         — Local OpenAI-compatible server (llama-server / Ollama / LM Studio).
 *   - "custom"        — User-configured OpenAI-compatible API endpoint.
 */

import { fetchModels, normalizeBaseUrl } from "./ai-connector.js";
import { runPuterChat, CURATED_PUTER_MODELS } from "./ai-puter.js";
import { runOfflineGemmaChat, GEMMA_MODELS } from "./ai-offline-gemma.js";
import { aiFetch } from "./platform.js";

export const BRAIN_STORAGE_KEY = "langbuildx_brain_v2";

export const VALID_BRAINS = Object.freeze([
  "auto",
  "puter",
  "gemma-offline",
  "local",
  "custom",
  "bridge",
]);

export const FORGE_BRIDGE_URL = "http://127.0.0.1:8787";

export const LOCAL_DISCOVERY_URLS = Object.freeze([
  "http://127.0.0.1:8080/v1",
  "http://localhost:11434/v1",
  "http://127.0.0.1:1234/v1",
]);

function getLocalStorage() {
  try {
    const store = globalThis?.localStorage;
    if (!store || typeof store.getItem !== "function" || typeof store.setItem !== "function") {
      return null;
    }
    return store;
  } catch {
    return null;
  }
}

function isCustomConfigured(engineConfig) {
  return Boolean(
    engineConfig &&
      typeof engineConfig.baseUrl === "string" &&
      engineConfig.baseUrl.trim() &&
      typeof engineConfig.modelId === "string" &&
      engineConfig.modelId.trim()
  );
}

function shortModelName(modelId) {
  const clean = String(modelId || "").trim();
  if (!clean) return "Auto";
  const parts = clean.split("/");
  return parts[parts.length - 1] || clean;
}

function gemmaDisplayName(modelId) {
  if (modelId && GEMMA_MODELS[modelId]) {
    return modelId === "gemma-4-E4B" ? "Gemma 4 E4B" : "Gemma 4 E2B";
  }
  if (String(modelId || "").toLowerCase().includes("e4b")) return "Gemma 4 E4B";
  return "Gemma 4 E2B";
}

/**
 * Load the persisted active brain selection.
 * Defaults to "auto" on fresh load or corrupt/invalid value.
 */
export function loadActiveBrain() {
  const store = getLocalStorage();
  if (!store) return "auto";
  try {
    const raw = store.getItem(BRAIN_STORAGE_KEY);
    if (raw && VALID_BRAINS.includes(raw)) {
      return raw;
    }
  } catch {
    // Ignore storage read errors.
  }
  return "auto";
}

/**
 * Persist the active brain selection.
 */
export function saveActiveBrain(brain) {
  if (!VALID_BRAINS.includes(brain)) {
    return false;
  }
  const store = getLocalStorage();
  if (!store) return false;
  try {
    store.setItem(BRAIN_STORAGE_KEY, brain);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve the effective AI provider given routing preference and live readiness.
 * @returns {"puter" | "gemma-offline" | "local" | "custom" | "none"}
 */
export function resolveActiveProvider({
  brain = "auto",
  isOnline = globalThis.navigator?.onLine !== false,
  puterSignedIn = false,
  gemmaReady = false,
  localServer = null,
  engineConfig = null,
} = {}) {
  const mode = VALID_BRAINS.includes(brain) ? brain : "auto";
  const hasLocal = Boolean(localServer?.baseUrl && String(localServer.baseUrl).trim());
  const hasCustom = isCustomConfigured(engineConfig);

  if (mode === "auto") {
    if (isOnline && puterSignedIn) return "puter";
    if (!isOnline && gemmaReady) return "gemma-offline";
    if (hasLocal) return "local";
    if (hasCustom) return "custom";
    if (gemmaReady) return "gemma-offline";
    return "none";
  }

  if (mode === "puter") {
    if (isOnline) return "puter";
    if (gemmaReady) return "gemma-offline";
    if (hasLocal) return "local";
    return "none";
  }

  if (mode === "gemma-offline") {
    return "gemma-offline";
  }

  if (mode === "local") {
    if (!isOnline && !hasLocal && gemmaReady) return "gemma-offline";
    return "local";
  }

  if (mode === "custom") {
    if (!isOnline && gemmaReady) return "gemma-offline";
    return "custom";
  }

  if (mode === "bridge") {
    return "bridge";
  }

  return "none";
}

/**
 * Format crisp pill label for the active brain.
 */
export function formatBrainLabel({
  brain = "auto",
  isOnline = globalThis.navigator?.onLine !== false,
  puterSignedIn = false,
  puterModel = CURATED_PUTER_MODELS[0],
  gemmaReady = false,
  gemmaModelId = "gemma-4-E2B",
  localServer = null,
  engineConfig = null,
} = {}) {
  const resolved = resolveActiveProvider({
    brain,
    isOnline,
    puterSignedIn,
    gemmaReady,
    localServer,
    engineConfig,
  });

  if (resolved === "puter") {
    return `🌐 Puter: ${shortModelName(puterModel)}`;
  }
  if (resolved === "gemma-offline") {
    return `⚡ Offline: ${gemmaDisplayName(gemmaModelId)}`;
  }
  if (resolved === "local") {
    return "🧠 Local Server";
  }
  if (resolved === "custom") {
    return "☁️ Custom API";
  }
  if (resolved === "bridge") {
    return "🔗 Forge Bridge";
  }
  return "AI: Sign in or Download";
}

/**
 * Explicitly probe local OpenAI-compatible servers in parallel.
 * MUST ONLY be called on user click ("Scan Local Servers"), NEVER on boot.
 */
export async function discoverLocalServers({ timeoutMs = 900 } = {}) {
  const probes = LOCAL_DISCOVERY_URLS.map(async (baseUrl) => {
    try {
      const result = await fetchModels({ baseUrl, apiKey: "", timeoutMs });
      if (!result || !result.ok) {
        return null;
      }
      const models = Array.isArray(result.models) ? result.models : [];
      const modelId = models[0]?.id || "";
      return {
        baseUrl,
        modelId,
        models,
        latencyMs: Number.isFinite(result.latencyMs) ? result.latencyMs : 0,
      };
    } catch {
      return null;
    }
  });

  try {
    const results = await Promise.all(probes);
    return results.filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Explicitly probe the optional local Forge Bridge SSE server (`GET /health`).
 * MUST ONLY be called on user opt-in, NEVER automatically on boot.
 */
export async function discoverForgeBridge({
  bridgeUrl = FORGE_BRIDGE_URL,
  timeoutMs = 600,
  fetchFn = aiFetch,
} = {}) {
  const cleanUrl = String(bridgeUrl || FORGE_BRIDGE_URL).trim().replace(/\/+$/, "");
  const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 600;
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timerId = controller
    ? setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // Ignore abort errors.
        }
      }, timeout)
    : null;

  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  try {
    const fn = typeof fetchFn === "function" ? fetchFn : globalThis.fetch;
    if (typeof fn !== "function") {
      return { ok: false, url: cleanUrl, latencyMs: 0, error: "Fetch API unavailable." };
    }
    const res = await fn(`${cleanUrl}/health`, {
      method: "GET",
      signal: controller ? controller.signal : undefined,
    });
    const endedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    const latencyMs = Math.max(0, Math.round(endedAt - startedAt));
    if (!res || !res.ok) {
      return {
        ok: false,
        url: cleanUrl,
        latencyMs,
        error: `Forge Bridge returned HTTP ${res?.status ?? 0}.`,
      };
    }
    let info = null;
    try {
      info = await res.json();
    } catch {
      info = {};
    }
    return {
      ok: true,
      url: cleanUrl,
      latencyMs,
      info: info && typeof info === "object" ? info : {},
    };
  } catch (err) {
    const endedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    const latencyMs = Math.max(0, Math.round(endedAt - startedAt));
    const isAbort = err?.name === "AbortError";
    return {
      ok: false,
      url: cleanUrl,
      latencyMs,
      error: isAbort
        ? `Forge Bridge health check timed out after ${timeout}ms.`
        : err?.message || "Forge Bridge unreachable.",
    };
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

async function runOpenAICompatibleChat({
  provider,
  baseUrl,
  apiKey = "",
  model,
  messages = [],
  tools,
  stream = false,
  signal,
  onToken,
}) {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (!cleanBase) {
    return {
      ok: false,
      provider,
      model: model || "",
      text: "",
      toolCalls: [],
      error: "No server URL configured. Open Engine Settings → Advanced.",
    };
  }

  const body = {
    model: model || "default",
    messages,
    stream: Boolean(stream && !tools),
  };
  if (Array.isArray(tools) && tools.length > 0) {
    body.tools = tools;
  }

  const headers = { "Content-Type": "application/json" };
  if (apiKey && String(apiKey).trim()) {
    headers.Authorization = `Bearer ${String(apiKey).trim()}`;
  }

  const res = await aiFetch(`${cleanBase}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (!res || !res.ok) {
    const status = res?.status ?? 0;
    let detail = "";
    try {
      const rawErr = await res.text();
      detail = rawErr.slice(0, 300);
    } catch {
      // Ignore body read failures.
    }
    return {
      ok: false,
      provider,
      model: body.model,
      text: "",
      toolCalls: [],
      error: `Request failed (HTTP ${status})${detail ? `: ${detail}` : "."}`,
    };
  }

  const data = await res.json();
  const choice = data?.choices?.[0];
  const msg = choice?.message || {};
  const text = typeof msg.content === "string" ? msg.content : "";
  const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  if (stream && typeof onToken === "function" && text) {
    onToken(text);
  }

  return {
    ok: true,
    provider,
    model: data?.model || body.model,
    text,
    toolCalls,
    raw: data,
  };
}

/**
 * Unified chat entrypoint routing to Puter.js, Offline Gemma 4, Local Server, or Custom API.
 */
export async function runChat({
  brain = "auto",
  messages = [],
  tools,
  stream = false,
  signal,
  onToken,
  puterModel = CURATED_PUTER_MODELS[0],
  gemmaModelId = "gemma-4-E2B",
  localServer = null,
  engineConfig = null,
  isOnline = globalThis.navigator?.onLine !== false,
  puterSignedIn = false,
  gemmaReady = false,
} = {}) {
  const provider = resolveActiveProvider({
    brain,
    isOnline,
    puterSignedIn,
    gemmaReady,
    localServer,
    engineConfig,
  });

  if (provider === "none") {
    return {
      ok: false,
      provider: "none",
      model: "",
      text: "",
      toolCalls: [],
      error: isOnline
        ? "No AI engine ready yet. Sign in with Puter or download Offline Gemma 4 E2B in Engine Settings."
        : "Offline with no cached model. Import a local .litertlm / .gguf file in Engine Settings.",
    };
  }

  if (provider === "puter") {
    try {
      const res = await runPuterChat({
        model: puterModel || CURATED_PUTER_MODELS[0],
        messages,
        tools,
        stream,
        signal,
        onToken,
      });
      return {
        ...res,
        provider: "puter",
        model: res?.model || puterModel || CURATED_PUTER_MODELS[0],
      };
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      return {
        ok: false,
        provider: "puter",
        model: puterModel || "",
        text: "",
        toolCalls: [],
        error: err?.message || "Puter chat request failed.",
      };
    }
  }

  if (provider === "gemma-offline") {
    try {
      const res = await runOfflineGemmaChat({
        modelId: gemmaModelId || "gemma-4-E2B",
        messages,
        tools,
        signal,
        onToken,
      });
      return {
        ...res,
        provider: "gemma-offline",
        model: gemmaModelId || "gemma-4-E2B",
      };
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      return {
        ok: false,
        provider: "gemma-offline",
        model: gemmaModelId || "gemma-4-E2B",
        text: "",
        toolCalls: [],
        error: err?.message || "Offline Gemma 4 chat request failed.",
      };
    }
  }

  if (provider === "local") {
    const baseUrl = localServer?.baseUrl || engineConfig?.baseUrl || "";
    const model = localServer?.modelId || engineConfig?.modelId || "";
    return runOpenAICompatibleChat({
      provider: "local",
      baseUrl,
      apiKey: engineConfig?.apiKey || "",
      model,
      messages,
      tools,
      stream,
      signal,
      onToken,
    });
  }

  if (provider === "bridge") {
    return {
      ok: false,
      provider: "bridge",
      model: "forge-bridge",
      text: "",
      toolCalls: [],
      error: "Forge Bridge streams via POST /forge. Use runForgeAgent() with bridge mode.",
    };
  }

  return runOpenAICompatibleChat({
    provider: "custom",
    baseUrl: engineConfig?.baseUrl || "",
    apiKey: engineConfig?.apiKey || "",
    model: engineConfig?.modelId || "",
    messages,
    tools,
    stream,
    signal,
    onToken,
  });
}

/**
 * Legacy helper alias kept for compatibility.
 */
export async function runWithActiveBrain(opts = {}) {
  return runChat(opts);
}
