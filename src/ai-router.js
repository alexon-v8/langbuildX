/**
 * langbuildX — Multi-Provider Auto-Switching AI Router & Failover Engine (v3)
 * Zero-dependency ES2022 module.
 *
 * Routing modes:
 *   - "auto"          — Ordered failover chain:
 *                       1. Puter.js (`google/gemini-3.8-flash` default)
 *                       2. OpenRouter Free (`openrouter/free` OAuth PKCE)
 *                       3. Custom API (Groq / Cerebras / Google AI Studio / NVIDIA NIM / DeepSeek / Custom)
 *                       4. Local Server (`llama-server` / Ollama / LM Studio)
 *                       5. Offline Gemma 4 (E2B / E4B cached / imported)
 *   - "puter"         — Explicit Online Puter.js (with failover if exhausted/offline).
 *   - "openrouter"    — Explicit OpenRouter Free OAuth (with failover if exhausted/offline).
 *   - "gemma-offline" — Explicit Offline Gemma 4 (E2B / E4B via LiteRT-LM / OPFS / native).
 *   - "local"         — Local OpenAI-compatible server (llama-server / Ollama / LM Studio).
 *   - "custom"        — User-configured OpenAI-compatible API endpoint.
 *   - "bridge"        — Optional local Forge Bridge SSE server.
 */

import { fetchModels, normalizeBaseUrl } from "./ai-connector.js";
import {
  DEFAULT_PUTER_MODEL,
  runPuterChat,
} from "./ai-puter.js";
import {
  loadOpenRouterConfig,
  runOpenRouterChat,
  OPENROUTER_DEFAULT_MODEL,
} from "./ai-oauth.js";
import { runOfflineGemmaChat, GEMMA_MODELS } from "./ai-offline-gemma.js";
import { aiFetch } from "./platform.js";

export const BRAIN_STORAGE_KEY = "langbuildx_brain_v2";

export const VALID_BRAINS = Object.freeze([
  "auto",
  "puter",
  "openrouter",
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

const CLOUD_PROVIDERS = new Set(["puter", "openrouter", "custom"]);
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60000;

const BILLING_ERROR_PATTERN =
  /\b(low balance|enough credits|insufficient credits|funding|upgrade your plan|payment required|out of credits)\b/i;
const RATE_LIMIT_PATTERN = /\b(rate limit|rate_limit|too many requests)\b/i;
const AUTH_ERROR_PATTERN =
  /\b(unauthorized|invalid api key|auth expired|authentication failed|forbidden|invalid token)\b/i;
const NETWORK_ERROR_PATTERN =
  /\b(failed to fetch|networkerror|network error|econnrefused|enotfound|err_internet_disconnected|offline|load failed)\b/i;
const TIMEOUT_ERROR_PATTERN = /\b(timed out|timeout|aborted)\b/i;
const MODEL_ERROR_PATTERN =
  /\b(model not found|unknown model|no such model|does not exist)\b/i;

/** @type {Map<string, { status: string, reason: string, kind: string, cooldownUntil: number }>} */
const providerHealthMap = new Map();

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

function safeLoadOpenRouterConfig() {
  try {
    return loadOpenRouterConfig() || { connected: false, apiKey: "", modelId: OPENROUTER_DEFAULT_MODEL };
  } catch {
    return { connected: false, apiKey: "", modelId: OPENROUTER_DEFAULT_MODEL };
  }
}

function resolveOpenRouterConnected(openRouterConnected) {
  if (typeof openRouterConnected === "boolean") {
    return openRouterConnected;
  }
  return Boolean(safeLoadOpenRouterConfig().connected);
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

function parseNumericStatus(err) {
  if (!err || typeof err !== "object") return 0;
  const candidates = [err.status, err.statusCode, err.httpStatus, err.error?.status];
  for (const c of candidates) {
    if (typeof c === "number" && Number.isFinite(c) && c >= 100 && c <= 599) {
      return Math.trunc(c);
    }
    if (typeof c === "string" && /^\d{3}$/.test(c.trim())) {
      return Number(c.trim());
    }
  }
  const msg = String(err.message || err.error || "");
  const match = msg.match(/\b(401|402|403|404|429|5\d{2})\b/);
  return match ? Number(match[1]) : 0;
}

function parseRetryAfterMs(err) {
  if (!err || typeof err !== "object") return 0;
  const raw =
    err.retryAfter ??
    (typeof err.headers?.get === "function"
      ? err.headers.get("retry-after")
      : err.headers?.["retry-after"] ?? err.headers?.["Retry-After"]);

  if (raw == null || raw === "") return 0;

  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.round(raw * 1000);
  }
  const str = String(raw).trim();
  if (!str) return 0;

  const num = Number(str);
  if (Number.isFinite(num) && num >= 0) {
    return Math.round(num * 1000);
  }

  const parsedDate = Date.parse(str);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }
  return 0;
}

function normalizeErrorMessage(err) {
  if (typeof err === "string") return err.trim() || "Unknown AI error.";
  if (!err || typeof err !== "object") return "Unknown AI error.";
  if (typeof err.message === "string" && err.message.trim()) return err.message.trim();
  if (typeof err.error === "string" && err.error.trim()) return err.error.trim();
  if (typeof err.error?.message === "string" && err.error.message.trim()) {
    return err.error.message.trim();
  }
  return "Unknown AI error.";
}

/**
 * Classify a provider error into a structured failover decision.
 *
 * @param {unknown} err
 * @returns {{
 *   kind: "billing_exhausted" | "rate_limited" | "auth_expired" | "offline_network" | "model_error" | "provider_error",
 *   status: number,
 *   retryAfterMs: number,
 *   message: string,
 *   shouldRetrySame: boolean,
 *   shouldTripBreaker: boolean,
 *   skipRemainingCloud: boolean,
 * }}
 */
export function classifyAiError(err) {
  const message = normalizeErrorMessage(err);
  const status = parseNumericStatus(err);
  const explicitKind = typeof err === "object" && err?.errorKind ? String(err.errorKind) : "";

  const isBilling =
    explicitKind === "billing_exhausted" ||
    status === 402 ||
    BILLING_ERROR_PATTERN.test(message) ||
    (/quota exceeded/i.test(message) && /(credit|balance|billing|fund|plan|payment|usage limit)/i.test(message));

  if (isBilling) {
    return {
      kind: "billing_exhausted",
      status: status || 402,
      retryAfterMs: 0,
      message,
      shouldRetrySame: false,
      shouldTripBreaker: true,
      skipRemainingCloud: false,
    };
  }

  if (status === 429 || RATE_LIMIT_PATTERN.test(message)) {
    const parsedRetry = parseRetryAfterMs(err);
    const retryAfterMs = parsedRetry > 0 ? parsedRetry : DEFAULT_RATE_LIMIT_COOLDOWN_MS;
    return {
      kind: "rate_limited",
      status: status || 429,
      retryAfterMs,
      message,
      shouldRetrySame: false,
      shouldTripBreaker: true,
      skipRemainingCloud: false,
    };
  }

  if (status === 401 || status === 403 || AUTH_ERROR_PATTERN.test(message)) {
    return {
      kind: "auth_expired",
      status: status || 401,
      retryAfterMs: 0,
      message,
      shouldRetrySame: false,
      shouldTripBreaker: true,
      skipRemainingCloud: false,
    };
  }

  const isOffline =
    globalThis.navigator?.onLine === false ||
    (err && typeof err === "object" && err.name === "AbortError") ||
    (err instanceof TypeError && NETWORK_ERROR_PATTERN.test(message)) ||
    (err && typeof err === "object" && err.name === "TypeError" && NETWORK_ERROR_PATTERN.test(message)) ||
    NETWORK_ERROR_PATTERN.test(message) ||
    TIMEOUT_ERROR_PATTERN.test(message);

  if (isOffline) {
    return {
      kind: "offline_network",
      status: status || 0,
      retryAfterMs: 0,
      message,
      shouldRetrySame: false,
      shouldTripBreaker: false,
      skipRemainingCloud: true,
    };
  }

  if (status === 404 || MODEL_ERROR_PATTERN.test(message)) {
    return {
      kind: "model_error",
      status: status || 404,
      retryAfterMs: 0,
      message,
      shouldRetrySame: false,
      shouldTripBreaker: false,
      skipRemainingCloud: false,
    };
  }

  return {
    kind: "provider_error",
    status: status || 0,
    retryAfterMs: 0,
    message,
    shouldRetrySame: false,
    shouldTripBreaker: false,
    skipRemainingCloud: false,
  };
}

/**
 * Get the current in-memory circuit-breaker health for a provider.
 * Cooldowns automatically recover once `Date.now() >= cooldownUntil`.
 */
export function getProviderHealth(providerId) {
  const key = String(providerId || "").trim();
  const entry = providerHealthMap.get(key);
  if (!entry) {
    return { status: "healthy", reason: "", kind: "", cooldownUntil: 0 };
  }
  if (entry.status === "cooldown" && entry.cooldownUntil > 0 && Date.now() >= entry.cooldownUntil) {
    providerHealthMap.delete(key);
    return { status: "healthy", reason: "", kind: "", cooldownUntil: 0 };
  }
  return { ...entry };
}

/**
 * Trip the in-memory circuit breaker for a provider based on a classified error.
 */
export function tripCircuitBreaker(providerId, classified) {
  const key = String(providerId || "").trim();
  if (!key || !classified) return;

  const reason = classified.message || classified.kind || "Provider unavailable";
  if (classified.kind === "billing_exhausted") {
    providerHealthMap.set(key, {
      status: "exhausted",
      reason,
      kind: classified.kind,
      cooldownUntil: 0,
    });
    return;
  }

  if (classified.kind === "auth_expired") {
    providerHealthMap.set(key, {
      status: "auth_error",
      reason,
      kind: classified.kind,
      cooldownUntil: 0,
    });
    return;
  }

  if (classified.kind === "rate_limited") {
    const cooldownMs =
      Number.isFinite(classified.retryAfterMs) && classified.retryAfterMs > 0
        ? classified.retryAfterMs
        : DEFAULT_RATE_LIMIT_COOLDOWN_MS;
    providerHealthMap.set(key, {
      status: "cooldown",
      reason,
      kind: classified.kind,
      cooldownUntil: Date.now() + cooldownMs,
    });
  }
}

/**
 * Reset the circuit breaker for a single provider (e.g. after re-login or key update).
 */
export function resetCircuitBreaker(providerId) {
  providerHealthMap.delete(String(providerId || "").trim());
}

/**
 * Reset all circuit breakers.
 */
export function resetAllCircuitBreakers() {
  providerHealthMap.clear();
}

/**
 * Return whether a provider is currently healthy and eligible for routing.
 */
export function isProviderAvailable(providerId) {
  return getProviderHealth(providerId).status === "healthy";
}

/**
 * Build the ordered failover candidate chain for the current environment and preferences.
 *
 * Order in `auto` mode:
 *   1. puter (`google/gemini-3.8-flash` default)
 *   2. openrouter (`openrouter/free`)
 *   3. custom (Groq / Cerebras / Google AI Studio / NVIDIA NIM / DeepSeek / Custom)
 *   4. local (`llama-server` / Ollama / LM Studio)
 *   5. gemma-offline (Gemma 4 E2B / E4B cached/imported)
 */
export function buildFailoverChain({
  brain = "auto",
  isOnline = globalThis.navigator?.onLine !== false,
  puterSignedIn = false,
  openRouterConnected,
  engineConfig = null,
  localServer = null,
  gemmaReady = false,
  triedProviders = null,
  skipCloud = false,
} = {}) {
  const mode = VALID_BRAINS.includes(brain) ? brain : "auto";
  if (mode === "bridge") {
    return ["bridge"];
  }

  const hasOpenRouter = resolveOpenRouterConnected(openRouterConnected);
  const hasCustom = isCustomConfigured(engineConfig);
  const hasLocal = Boolean(localServer?.baseUrl && String(localServer.baseUrl).trim());

  const tried = new Set();
  if (triedProviders instanceof Set || Array.isArray(triedProviders)) {
    for (const id of triedProviders) {
      tried.add(String(id));
    }
  }

  const allowCloud = Boolean(isOnline && !skipCloud);
  const ordered = [];
  const pushEligible = (id, forceExplicit = false) => {
    if (!id || ordered.includes(id)) return;
    if (tried.has(id)) return;
    if (!isProviderAvailable(id)) return;
    if (CLOUD_PROVIDERS.has(id) && !allowCloud) return;
    if (!forceExplicit) {
      if (id === "puter" && !puterSignedIn) return;
      if (id === "openrouter" && !hasOpenRouter) return;
      if (id === "custom" && !hasCustom) return;
      if (id === "local" && !hasLocal) return;
      if (id === "gemma-offline" && !gemmaReady) return;
    }
    ordered.push(id);
  };

  if (mode !== "auto") {
    pushEligible(mode, true);
  }

  pushEligible("puter");
  pushEligible("openrouter");
  pushEligible("custom");
  pushEligible("local");
  pushEligible("gemma-offline");

  return ordered;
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
 * Resolve the effective primary AI provider given routing preference, health, and live readiness.
 * @returns {"puter" | "openrouter" | "gemma-offline" | "local" | "custom" | "bridge" | "none"}
 */
export function resolveActiveProvider(opts = {}) {
  const chain = buildFailoverChain(opts);
  return chain[0] || "none";
}

/**
 * Short display name for failover toasts and status badges.
 */
export function formatProviderShortName(providerId) {
  switch (providerId) {
    case "puter":
      return "Puter";
    case "openrouter":
      return "OpenRouter Free";
    case "gemma-offline":
      return "Offline Gemma 4";
    case "local":
      return "Local Server";
    case "custom":
      return "Custom API";
    case "bridge":
      return "Forge Bridge";
    default:
      return "AI";
  }
}

/**
 * Format crisp pill label for the active brain.
 */
export function formatBrainLabel({
  brain = "auto",
  isOnline = globalThis.navigator?.onLine !== false,
  puterSignedIn = false,
  puterModel = DEFAULT_PUTER_MODEL,
  openRouterConnected,
  gemmaReady = false,
  gemmaModelId = "gemma-4-E2B",
  localServer = null,
  engineConfig = null,
} = {}) {
  const resolved = resolveActiveProvider({
    brain,
    isOnline,
    puterSignedIn,
    openRouterConnected,
    gemmaReady,
    localServer,
    engineConfig,
  });

  if (resolved === "puter") {
    return `🌐 Puter: ${shortModelName(puterModel || DEFAULT_PUTER_MODEL)}`;
  }
  if (resolved === "openrouter") {
    return "🌐 OpenRouter Free";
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
  let cleanBase = "";
  try {
    cleanBase = normalizeBaseUrl(baseUrl);
  } catch (err) {
    const errObj = new Error(err?.message || "No server URL configured. Open Engine Settings → Advanced.");
    errObj.status = 0;
    return {
      ok: false,
      provider,
      model: model || "",
      text: "",
      toolCalls: [],
      error: errObj.message,
      rawError: errObj,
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
    const errObj = new Error(`Request failed (HTTP ${status})${detail ? `: ${detail}` : "."}`);
    errObj.status = status;
    errObj.headers = res?.headers;
    const retryAfter =
      typeof res?.headers?.get === "function" ? res.headers.get("retry-after") : null;
    if (retryAfter != null) errObj.retryAfter = retryAfter;
    return {
      ok: false,
      provider,
      model: body.model,
      text: "",
      toolCalls: [],
      error: errObj.message,
      rawError: errObj,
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

async function invokeSingleProvider(providerId, opts) {
  const {
    messages = [],
    tools,
    stream = false,
    signal,
    onToken,
    puterModel = DEFAULT_PUTER_MODEL,
    openRouterModel,
    gemmaModelId = "gemma-4-E2B",
    localServer = null,
    engineConfig = null,
  } = opts;

  if (providerId === "puter") {
    const effectiveModel = puterModel || DEFAULT_PUTER_MODEL;
    const res = await runPuterChat({
      model: effectiveModel,
      messages,
      tools,
      stream,
      signal,
      onToken,
    });
    return {
      ...res,
      provider: "puter",
      model: res?.model || effectiveModel,
    };
  }

  if (providerId === "openrouter") {
    const orConfig = safeLoadOpenRouterConfig();
    const effectiveModel = openRouterModel || orConfig.modelId || OPENROUTER_DEFAULT_MODEL;
    const res = await runOpenRouterChat({
      model: effectiveModel,
      messages,
      tools,
      stream,
      signal,
      onToken,
    });
    return {
      ...res,
      provider: "openrouter",
      model: res?.model || effectiveModel,
    };
  }

  if (providerId === "gemma-offline") {
    const effectiveModel = gemmaModelId || "gemma-4-E2B";
    const res = await runOfflineGemmaChat({
      modelId: effectiveModel,
      messages,
      tools,
      signal,
      onToken,
    });
    return {
      ...res,
      provider: "gemma-offline",
      model: effectiveModel,
    };
  }

  if (providerId === "local") {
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

  if (providerId === "bridge") {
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
 * Unified chat entrypoint with error classification, in-memory circuit breaker,
 * and automatic ordered failover across configured providers.
 */
export async function runChat({
  brain = "auto",
  messages = [],
  tools,
  stream = false,
  signal,
  onToken,
  puterModel = DEFAULT_PUTER_MODEL,
  openRouterModel,
  gemmaModelId = "gemma-4-E2B",
  localServer = null,
  engineConfig = null,
  isOnline = globalThis.navigator?.onLine !== false,
  puterSignedIn = false,
  openRouterConnected,
  gemmaReady = false,
  triedProviders = null,
  onFailover = null,
} = {}) {
  const tried = new Set();
  if (triedProviders instanceof Set || Array.isArray(triedProviders)) {
    for (const id of triedProviders) {
      tried.add(String(id));
    }
  }

  let skipCloud = false;
  const failures = [];

  const getNextCandidates = () =>
    buildFailoverChain({
      brain,
      isOnline,
      puterSignedIn,
      openRouterConnected,
      engineConfig,
      localServer,
      gemmaReady,
      triedProviders: tried,
      skipCloud,
    });

  let candidates = getNextCandidates();
  if (candidates.length === 0) {
    return {
      ok: false,
      provider: "none",
      model: "",
      text: "",
      toolCalls: [],
      exhaustedAll: true,
      failures,
      error: isOnline
        ? "No AI engine ready yet. Sign in with Puter, connect OpenRouter Free, or download Offline Gemma 4 E2B in Engine Settings."
        : "Offline with no cached model. Import a local .litertlm / .gguf file in Engine Settings.",
    };
  }

  while (candidates.length > 0) {
    const providerId = candidates[0];
    tried.add(providerId);

    let result = null;
    let thrownErr = null;

    try {
      result = await invokeSingleProvider(providerId, {
        messages,
        tools,
        stream,
        signal,
        onToken,
        puterModel,
        openRouterModel,
        gemmaModelId,
        localServer,
        engineConfig,
      });
    } catch (err) {
      if (err?.userAborted === true) {
        throw err;
      }
      thrownErr = err;
    }

    if (result && result.ok) {
      return {
        ...result,
        ok: true,
        provider: providerId,
        failures,
      };
    }

    if (providerId === "bridge") {
      return {
        ...result,
        ok: false,
        provider: "bridge",
        exhaustedAll: true,
        failures,
      };
    }

    const errToClassify =
      thrownErr ||
      result?.rawError ||
      Object.assign(new Error(result?.error || `${formatProviderShortName(providerId)} failed.`), {
        status: result?.status,
        retryAfter: result?.retryAfter,
        headers: result?.headers,
        errorKind: result?.errorKind,
      });

    const classified = classifyAiError(errToClassify);
    if (classified.shouldTripBreaker) {
      tripCircuitBreaker(providerId, classified);
    }
    if (classified.skipRemainingCloud) {
      skipCloud = true;
    }

    failures.push({
      provider: providerId,
      kind: classified.kind,
      status: classified.status,
      error: classified.message,
      classified,
    });

    candidates = getNextCandidates();
    if (candidates.length > 0 && typeof onFailover === "function") {
      try {
        onFailover({
          from: providerId,
          to: candidates[0],
          reason: classified.kind,
          kind: classified.kind,
          message: classified.message,
        });
      } catch {
        // Ignore observer errors so failover continues cleanly.
      }
    }
  }

  const last = failures[failures.length - 1];
  return {
    ok: false,
    provider: last?.provider || "none",
    model: "",
    text: "",
    toolCalls: [],
    classified: last?.classified,
    exhaustedAll: true,
    failures,
    error: last
      ? `All AI providers failed (${failures.map((f) => `${formatProviderShortName(f.provider)}: ${f.kind}`).join(", ")}). Last error: ${last.error}`
      : "No available AI providers left to try.",
  };
}

/**
 * Legacy helper alias kept for compatibility.
 */
export async function runWithActiveBrain(opts = {}) {
  return runChat(opts);
}
