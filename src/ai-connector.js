/**
 * LangBuildX AI Engine Connector
 * Zero-dependency ES2022 module for OpenAI-compatible local & cloud endpoints.
 */

export const ENGINE_STORAGE_KEY = "langbuildx_engine_config_v1";
export const ENGINE_SESSION_KEY = "langbuildx_engine_session_key_v1";

import { aiFetch } from "./platform.js";

export const AI_PRESETS = [
  {
    id: "ollama",
    label: "Ollama (Local)",
    baseUrl: "http://localhost:11434/v1",
    kind: "local",
    note: "Start with OLLAMA_ORIGINS=* ollama serve to allow browser requests.",
  },
  {
    id: "lm-studio",
    label: "LM Studio (Local)",
    baseUrl: "http://localhost:1234/v1",
    kind: "local",
    note: "Enable Local Server and CORS inside LM Studio Developer settings.",
  },
  {
    id: "llama-server",
    label: "llama-server (Local)",
    baseUrl: "http://127.0.0.1:8080/v1",
    kind: "local",
    note: "Run llama-server with --port 8080 (CORS enabled for browser access).",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    kind: "cloud",
    note: "Requires an OpenRouter API key.",
  },
  {
    id: "nvidia-nim",
    label: "NVIDIA NIM",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    kind: "cloud",
    note: "Requires an NVIDIA API key.",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    kind: "cloud",
    note: "Requires a DeepSeek API key.",
  },
  {
    id: "groq",
    label: "Groq (Free Tier)",
    baseUrl: "https://api.groq.com/openai/v1",
    kind: "cloud",
    note: "Fast free tier available — requires a Groq API key.",
  },
  {
    id: "cerebras",
    label: "Cerebras (Free Tier)",
    baseUrl: "https://api.cerebras.ai/v1",
    kind: "cloud",
    note: "Fast free tier available — requires a Cerebras API key.",
  },
  {
    id: "google-ai-studio",
    label: "Google AI Studio (Gemini)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    kind: "cloud",
    note: "OpenAI-compatible Gemini endpoint — requires a Google AI Studio API key.",
  },
];

function getStorage(kind) {
  try {
    const store = globalThis?.[kind];
    if (!store || typeof store.getItem !== "function" || typeof store.setItem !== "function") {
      return null;
    }
    return store;
  } catch {
    return null;
  }
}

function nowMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/**
 * Trim whitespace, strip trailing slashes only, preserve exact path,
 * and validate http: or https: protocol.
 * @param {string} rawUrl
 * @returns {string}
 */
export function normalizeBaseUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    throw new TypeError("Base URL must be a non-empty string.");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new TypeError("Base URL cannot be empty.");
  }
  const stripped = trimmed.replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(stripped);
  } catch {
    throw new TypeError(`Invalid base URL: "${trimmed}". Include http:// or https://.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError(`Unsupported protocol "${parsed.protocol}". Use http:// or https://.`);
  }
  return stripped;
}

/**
 * Load engine configuration from localStorage / sessionStorage.
 * Handles unavailable or corrupt storage gracefully.
 * @returns {{ presetId: string, baseUrl: string, modelId: string, apiKey: string, rememberKey: boolean }}
 */
export function loadEngineConfig() {
  const fallback = {
    presetId: "",
    baseUrl: "",
    modelId: "",
    apiKey: "",
    rememberKey: false,
  };

  const local = getStorage("localStorage");
  const session = getStorage("sessionStorage");

  let meta = null;
  if (local) {
    try {
      const raw = local.getItem(ENGINE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          meta = parsed;
        }
      }
    } catch {
      meta = null;
    }
  }

  const rememberKey = meta?.rememberKey === true;
  let apiKey = "";

  if (rememberKey) {
    apiKey = typeof meta?.apiKey === "string" ? meta.apiKey : "";
  } else if (session) {
    try {
      apiKey = session.getItem(ENGINE_SESSION_KEY) ?? "";
    } catch {
      apiKey = "";
    }
  }

  return {
    presetId: typeof meta?.presetId === "string" ? meta.presetId : fallback.presetId,
    baseUrl: typeof meta?.baseUrl === "string" ? meta.baseUrl : fallback.baseUrl,
    modelId: typeof meta?.modelId === "string" ? meta.modelId : fallback.modelId,
    apiKey,
    rememberKey,
  };
}

/**
 * Persist engine configuration.
 * When rememberKey is false, no apiKey property is stored in localStorage.
 * @param {{ presetId?: string, baseUrl?: string, modelId?: string, apiKey?: string, rememberKey?: boolean }} config
 * @returns {boolean}
 */
export function saveEngineConfig({
  presetId = "",
  baseUrl = "",
  modelId = "",
  apiKey = "",
  rememberKey = false,
} = {}) {
  const local = getStorage("localStorage");
  const session = getStorage("sessionStorage");
  const cleanKey = typeof apiKey === "string" ? apiKey : "";
  const remember = rememberKey === true;

  if (!local) {
    return false;
  }

  try {
    if (remember) {
      const payload = {
        presetId: String(presetId ?? ""),
        baseUrl: String(baseUrl ?? ""),
        modelId: String(modelId ?? ""),
        rememberKey: true,
        apiKey: cleanKey,
      };
      local.setItem(ENGINE_STORAGE_KEY, JSON.stringify(payload));
      if (session) {
        session.removeItem(ENGINE_SESSION_KEY);
      }
    } else {
      const payload = {
        presetId: String(presetId ?? ""),
        baseUrl: String(baseUrl ?? ""),
        modelId: String(modelId ?? ""),
        rememberKey: false,
      };
      local.setItem(ENGINE_STORAGE_KEY, JSON.stringify(payload));
      if (session) {
        if (cleanKey.length > 0) {
          session.setItem(ENGINE_SESSION_KEY, cleanKey);
        } else {
          session.removeItem(ENGINE_SESSION_KEY);
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove any saved API key from both localStorage and sessionStorage.
 * @returns {boolean}
 */
export function clearSavedApiKey() {
  const local = getStorage("localStorage");
  const session = getStorage("sessionStorage");
  let ok = true;

  if (local) {
    try {
      const raw = local.getItem(ENGINE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          delete parsed.apiKey;
          parsed.rememberKey = false;
          local.setItem(ENGINE_STORAGE_KEY, JSON.stringify(parsed));
        }
      }
    } catch {
      ok = false;
    }
  }

  if (session) {
    try {
      session.removeItem(ENGINE_SESSION_KEY);
    } catch {
      ok = false;
    }
  }

  return ok;
}

/**
 * Produce a plain-English troubleshooting string for connection errors.
 * @param {unknown} err
 * @param {string} [baseUrl=""]
 * @param {number} [status=0]
 * @returns {string}
 */
export function diagnoseConnectionError(err, baseUrl = "", status = 0) {
  const urlStr = typeof baseUrl === "string" ? baseUrl.toLowerCase() : "";
  const isOllama = urlStr.includes(":11434") || urlStr.includes("11434/");
  const isLocal =
    isOllama ||
    urlStr.includes("localhost") ||
    urlStr.includes("127.0.0.1") ||
    urlStr.includes("[::1]");

  if (status === 401 || status === 403) {
    return "Authentication failed (HTTP " + status + "). Check that your API key is present, valid, and has access to this endpoint.";
  }
  if (status === 404) {
    return "Endpoint not found (HTTP 404). Verify the base URL path (for example, whether it should end with /v1) or try the optional Ping Chat check.";
  }
  if (status >= 500) {
    return "The server returned an internal error (HTTP " + status + "). Wait a moment and retry, or check the provider/server logs.";
  }

  if (err && typeof err === "object" && err.name === "AbortError") {
    return "The request timed out before the server responded. Confirm the server is running and responsive, or try again.";
  }

  if (err instanceof TypeError || (err && typeof err === "object" && err.name === "TypeError")) {
    if (isOllama) {
      return "Could not reach Ollama from the browser (network or CORS blocked). Restart Ollama with CORS enabled: OLLAMA_ORIGINS=* ollama serve";
    }
    if (isLocal) {
      return "Could not reach your local server (network or CORS blocked). Make sure the server is running and started with CORS enabled (--cors or in app settings).";
    }
    return "Network request failed or was blocked by CORS. Check the URL, your internet connection, and whether the endpoint allows browser requests.";
  }

  if (err instanceof Error && err.message) {
    return err.message;
  }
  return "Connection failed due to a network or CORS error. Verify the base URL and that the server allows browser requests.";
}

function parseModelList(payload) {
  let rawList = [];
  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (payload && typeof payload === "object") {
    if (Array.isArray(payload.data)) {
      rawList = payload.data;
    } else if (Array.isArray(payload.models)) {
      rawList = payload.models;
    }
  }

  const seen = new Set();
  const models = [];
  for (const item of rawList) {
    const id =
      typeof item === "string"
        ? item.trim()
        : typeof item?.id === "string"
          ? item.id.trim()
          : typeof item?.name === "string"
            ? item.name.trim()
            : "";
    if (id && !seen.has(id)) {
      seen.add(id);
      models.push({
        id,
        label: id,
      });
    }
  }
  return models;
}

function buildHeaders(apiKey, extra = {}) {
  const headers = { ...extra };
  const cleanKey = typeof apiKey === "string" ? apiKey.trim() : "";
  if (cleanKey.length > 0) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  return headers;
}

/**
 * Fetch available models from GET `${normalized}/models`.
 * @param {{ baseUrl: string, apiKey?: string, timeoutMs?: number }} config
 * @returns {Promise<{ ok: boolean, models: Array<{ id: string, label: string }>, latencyMs: number, status: number, error: string, hint: string }>}
 */
export async function fetchModels({ baseUrl, apiKey = "", timeoutMs = 10000 } = {}) {
  let normalized;
  try {
    normalized = normalizeBaseUrl(baseUrl);
  } catch (err) {
    return {
      ok: false,
      models: [],
      latencyMs: 0,
      status: 0,
      error: err.message,
      hint: err.message,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = nowMs();

  try {
    const res = await aiFetch(`${normalized}/models`, {
      method: "GET",
      headers: buildHeaders(apiKey, { Accept: "application/json" }),
      signal: controller.signal,
    });
    const latencyMs = Math.max(0, Math.round(nowMs() - start));

    if (!res.ok) {
      const error = `HTTP ${res.status} ${res.statusText || ""}`.trim();
      return {
        ok: false,
        models: [],
        latencyMs,
        status: res.status,
        error,
        hint: diagnoseConnectionError(null, normalized, res.status),
      };
    }

    let payload = null;
    try {
      payload = await res.json();
    } catch {
      return {
        ok: false,
        models: [],
        latencyMs,
        status: res.status,
        error: "Server returned non-JSON response from /models.",
        hint: "Verify the base URL points to an OpenAI-compatible API endpoint.",
      };
    }

    const models = parseModelList(payload);
    return {
      ok: true,
      models,
      latencyMs,
      status: res.status,
      error: "",
      hint: "",
    };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(nowMs() - start));
    const error = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      models: [],
      latencyMs,
      status: 0,
      error,
      hint: diagnoseConnectionError(err, normalized, 0),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Test connectivity to the configured endpoint via fetchModels().
 * @param {{ baseUrl: string, apiKey?: string, timeoutMs?: number }} config
 * @returns {Promise<{ ok: boolean, status: "connected" | "unreachable", latencyMs: number, models: Array<{ id: string, label: string }>, statusCode: number, message: string, hint: string }>}
 */
export async function testConnection(config = {}) {
  const result = await fetchModels(config);
  if (result.ok) {
    const count = result.models.length;
    return {
      ok: true,
      status: "connected",
      latencyMs: result.latencyMs,
      models: result.models,
      statusCode: result.status,
      message:
        count > 0
          ? `Connected (${count} model${count === 1 ? "" : "s"} found in ${result.latencyMs} ms).`
          : `Connected (${result.latencyMs} ms, no models listed).`,
      hint: "",
    };
  }

  return {
    ok: false,
    status: "unreachable",
    latencyMs: result.latencyMs,
    models: [],
    statusCode: result.status,
    message: result.error || "Unable to reach endpoint.",
    hint: result.hint,
  };
}

/**
 * Optional minimal chat completion probe: POST `${normalized}/chat/completions`.
 * @param {{ baseUrl: string, apiKey?: string, modelId: string, timeoutMs?: number }} config
 * @returns {Promise<{ ok: boolean, latencyMs: number, status: number, message: string, hint: string }>}
 */
export async function pingChat({ baseUrl, apiKey = "", modelId, timeoutMs = 15000 } = {}) {
  let normalized;
  try {
    normalized = normalizeBaseUrl(baseUrl);
  } catch (err) {
    return {
      ok: false,
      latencyMs: 0,
      status: 0,
      message: err.message,
      hint: err.message,
    };
  }

  const cleanModel = typeof modelId === "string" ? modelId.trim() : "";
  if (!cleanModel) {
    return {
      ok: false,
      latencyMs: 0,
      status: 0,
      message: "Select or enter a model ID before running Ping Chat.",
      hint: "Provide a modelId supported by this endpoint.",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = nowMs();

  try {
    const res = await aiFetch(`${normalized}/chat/completions`, {
      method: "POST",
      headers: buildHeaders(apiKey, {
        "Content-Type": "application/json",
        Accept: "application/json",
      }),
      body: JSON.stringify({
        model: cleanModel,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 4,
      }),
      signal: controller.signal,
    });
    const latencyMs = Math.max(0, Math.round(nowMs() - start));

    if (!res.ok) {
      return {
        ok: false,
        latencyMs,
        status: res.status,
        message: `HTTP ${res.status} ${res.statusText || ""}`.trim(),
        hint: diagnoseConnectionError(null, normalized, res.status),
      };
    }

    return {
      ok: true,
      latencyMs,
      status: res.status,
      message: `Chat endpoint responded in ${latencyMs} ms.`,
      hint: "",
    };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(nowMs() - start));
    return {
      ok: false,
      latencyMs,
      status: 0,
      message: err instanceof Error ? err.message : String(err),
      hint: diagnoseConnectionError(err, normalized, 0),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Build ready-to-run local weight launch commands for either a local .gguf file
 * path or a Hugging Face repository ID.
 * @param {string} [input=""]
 * @returns {{ mode: "local" | "hf", target: string, llamaServerCmd: string, ollamaCmd: string }}
 */
export function buildLocalWeightCommands(input = "") {
  const DEFAULT_HF_REPO = "ggml-org/gemma-4-E2B-GGUF";
  let target = typeof input === "string" ? input.trim() : "";

  if (!target) {
    return {
      mode: "hf",
      target: DEFAULT_HF_REPO,
      llamaServerCmd: `llama-server -hf ${DEFAULT_HF_REPO} --port 8080`,
      ollamaCmd: `ollama run hf.co/${DEFAULT_HF_REPO}`,
    };
  }

  target = target.replace(/^https?:\/\/huggingface\.co\//i, "").replace(/\/+$/, "");

  if (!target) {
    return {
      mode: "hf",
      target: DEFAULT_HF_REPO,
      llamaServerCmd: `llama-server -hf ${DEFAULT_HF_REPO} --port 8080`,
      ollamaCmd: `ollama run hf.co/${DEFAULT_HF_REPO}`,
    };
  }

  const isLocalGguf =
    /\.gguf$/i.test(target) ||
    target.startsWith("/") ||
    target.startsWith("./") ||
    target.startsWith("~") ||
    /^[a-zA-Z]:\\/.test(target);

  if (isLocalGguf) {
    return {
      mode: "local",
      target,
      llamaServerCmd: `llama-server -m "${target}" --port 8080`,
      ollamaCmd: "",
    };
  }

  return {
    mode: "hf",
    target,
    llamaServerCmd: `llama-server -hf ${target} --port 8080`,
    ollamaCmd: `ollama run hf.co/${target}`,
  };
}
