/**
 * langbuildX — OpenRouter OAuth PKCE Client
 * Pure Web Crypto ES2022 module. Zero external dependencies, zero backend,
 * and zero embedded developer API keys.
 */

import { aiFetch, isNative, platform, startOAuthLoopback } from "./platform.js";

export const OPENROUTER_AUTH_URL = "https://openrouter.ai/auth";
export const OPENROUTER_KEYS_URL = "https://openrouter.ai/api/v1/auth/keys";
export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
export const OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
export const OPENROUTER_DEFAULT_MODEL = "openrouter/free";

export const OPENROUTER_KEY_STORAGE = "langbuildx_openrouter_key_v2";
export const OPENROUTER_SESSION_KEY = "langbuildx_openrouter_session_key_v2";
export const OPENROUTER_VERIFIER_KEY = "langbuildx_openrouter_pkce_verifier_v2";
export const OPENROUTER_MODEL_STORAGE = "langbuildx_openrouter_model_v2";

function getStorage(kind) {
  try {
    if (kind === "local" && typeof globalThis.localStorage !== "undefined") {
      return globalThis.localStorage;
    }
    if (kind === "session" && typeof globalThis.sessionStorage !== "undefined") {
      return globalThis.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function getCrypto() {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== "function") {
    throw new Error("Web Crypto API is unavailable in this environment.");
  }
  return c;
}

/**
 * Base64URL-encode a byte array or ArrayBuffer (RFC 4648 §5, no padding).
 * @param {Uint8Array | ArrayBuffer} bytes
 * @returns {string}
 */
export function base64UrlEncode(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += 1) {
    binary += String.fromCharCode(view[i]);
  }
  const b64 =
    typeof globalThis.btoa === "function"
      ? globalThis.btoa(binary)
      : Buffer.from(view).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Generate a cryptographically random URL-safe PKCE code verifier.
 * @param {number} [length=64]
 * @returns {string}
 */
export function generateCodeVerifier(length = 64) {
  const targetLen = Math.max(43, Math.min(128, Math.floor(Number(length) || 64)));
  const byteCount = Math.ceil((targetLen * 3) / 4);
  const randomBytes = new Uint8Array(byteCount);
  getCrypto().getRandomValues(randomBytes);
  return base64UrlEncode(randomBytes).slice(0, targetLen);
}

/**
 * Compute the S256 PKCE code challenge for a given code verifier.
 * @param {string} verifier
 * @returns {Promise<string>}
 */
export async function generateCodeChallenge(verifier) {
  const c = getCrypto();
  if (!c.subtle || typeof c.subtle.digest !== "function") {
    throw new Error("Web Crypto SubtleCrypto SHA-256 is unavailable.");
  }
  const encoded = new TextEncoder().encode(String(verifier || ""));
  const digest = await c.subtle.digest("SHA-256", encoded);
  return base64UrlEncode(new Uint8Array(digest));
}

/**
 * Build the OpenRouter OAuth PKCE authorization URL.
 * @param {{ callbackUrl: string, codeChallenge: string }} params
 * @returns {string}
 */
export function buildOpenRouterAuthUrl({ callbackUrl, codeChallenge }) {
  const url = new URL(OPENROUTER_AUTH_URL);
  url.searchParams.set("callback_url", String(callbackUrl || ""));
  url.searchParams.set("code_challenge", String(codeChallenge || ""));
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

/**
 * Load stored OpenRouter configuration.
 * Checks localStorage (remembered key) first, then sessionStorage (ephemeral key).
 * @returns {{ connected: boolean, apiKey: string, modelId: string, rememberKey: boolean }}
 */
export function loadOpenRouterConfig() {
  const local = getStorage("local");
  const session = getStorage("session");

  let apiKey = "";
  let rememberKey = false;

  try {
    const remembered = local?.getItem(OPENROUTER_KEY_STORAGE) || "";
    if (remembered) {
      apiKey = remembered;
      rememberKey = true;
    } else {
      apiKey = session?.getItem(OPENROUTER_SESSION_KEY) || "";
      rememberKey = false;
    }
  } catch {
    apiKey = "";
    rememberKey = false;
  }

  let modelId = OPENROUTER_DEFAULT_MODEL;
  try {
    modelId =
      local?.getItem(OPENROUTER_MODEL_STORAGE) ||
      session?.getItem(OPENROUTER_MODEL_STORAGE) ||
      OPENROUTER_DEFAULT_MODEL;
  } catch {
    modelId = OPENROUTER_DEFAULT_MODEL;
  }

  return {
    connected: Boolean(apiKey),
    apiKey,
    modelId: modelId || OPENROUTER_DEFAULT_MODEL,
    rememberKey,
  };
}

/**
 * Persist an OpenRouter API key.
 * Strictly never writes the API key to localStorage unless `remember === true`.
 * @param {string} apiKey
 * @param {{ remember?: boolean, modelId?: string }} [options]
 * @returns {{ connected: boolean, apiKey: string, modelId: string, rememberKey: boolean }}
 */
export function saveOpenRouterKey(
  apiKey,
  { remember = false, modelId = OPENROUTER_DEFAULT_MODEL } = {}
) {
  const cleanKey = typeof apiKey === "string" ? apiKey.trim() : "";
  const cleanModel =
    typeof modelId === "string" && modelId.trim()
      ? modelId.trim()
      : OPENROUTER_DEFAULT_MODEL;
  const shouldRemember = Boolean(remember === true && cleanKey);

  const local = getStorage("local");
  const session = getStorage("session");

  try {
    if (shouldRemember) {
      local?.setItem(OPENROUTER_KEY_STORAGE, cleanKey);
      session?.removeItem(OPENROUTER_SESSION_KEY);
    } else {
      local?.removeItem(OPENROUTER_KEY_STORAGE);
      if (cleanKey) {
        session?.setItem(OPENROUTER_SESSION_KEY, cleanKey);
      } else {
        session?.removeItem(OPENROUTER_SESSION_KEY);
      }
    }
    if (local) {
      local.setItem(OPENROUTER_MODEL_STORAGE, cleanModel);
    } else {
      session?.setItem(OPENROUTER_MODEL_STORAGE, cleanModel);
    }
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }

  return {
    connected: Boolean(cleanKey),
    apiKey: cleanKey,
    modelId: cleanModel,
    rememberKey: shouldRemember,
  };
}

/**
 * Clear all OpenRouter OAuth keys and PKCE verifier from local and session storage.
 */
export function clearOpenRouterAuth() {
  const local = getStorage("local");
  const session = getStorage("session");
  try {
    local?.removeItem(OPENROUTER_KEY_STORAGE);
    session?.removeItem(OPENROUTER_SESSION_KEY);
    session?.removeItem(OPENROUTER_VERIFIER_KEY);
  } catch {
    // Ignore storage cleanup errors.
  }
}

/**
 * Start the OpenRouter OAuth PKCE flow.
 * Generates and stores a PKCE verifier in sessionStorage, resolves the callback URL
 * (using the Tauri desktop loopback listener when running natively on desktop),
 * and returns the authorization URL.
 * @param {{ remember?: boolean, callbackUrl?: string }} [options]
 * @returns {Promise<{ ok: boolean, authUrl: string, codeChallenge: string, callbackUrl: string, remember: boolean }>}
 */
export async function startOpenRouterOAuth({ remember = false, callbackUrl } = {}) {
  const verifier = generateCodeVerifier(64);
  const codeChallenge = await generateCodeChallenge(verifier);

  const session = getStorage("session");
  try {
    session?.setItem(OPENROUTER_VERIFIER_KEY, verifier);
  } catch {
    // Proceed even if storage is unavailable; caller may pass verifier directly.
  }

  let resolvedCallback = typeof callbackUrl === "string" ? callbackUrl.trim() : "";
  if (!resolvedCallback) {
    if (isNative && platform === "desktop") {
      resolvedCallback = await startOAuthLoopback();
    } else if (typeof window !== "undefined" && window.location) {
      resolvedCallback = `${window.location.origin}${window.location.pathname}`;
    } else {
      throw new Error("Unable to determine OAuth callback URL.");
    }
  }

  const authUrl = buildOpenRouterAuthUrl({
    callbackUrl: resolvedCallback,
    codeChallenge,
  });

  return {
    ok: true,
    authUrl,
    codeChallenge,
    callbackUrl: resolvedCallback,
    remember: Boolean(remember),
  };
}

/**
 * Exchange an OpenRouter OAuth authorization code and PKCE verifier for a scoped API key.
 * @param {{ code: string, codeVerifier: string, remember?: boolean, fetchFn?: typeof fetch }} params
 * @returns {Promise<{ ok: boolean, apiKey?: string, modelId?: string, status?: number, error?: string }>}
 */
export async function exchangeOpenRouterCode({
  code,
  codeVerifier,
  remember = false,
  fetchFn,
} = {}) {
  const cleanCode = typeof code === "string" ? code.trim() : "";
  const cleanVerifier = typeof codeVerifier === "string" ? codeVerifier.trim() : "";
  if (!cleanCode) {
    return { ok: false, status: 400, error: "Missing OAuth authorization code." };
  }
  if (!cleanVerifier) {
    return { ok: false, status: 400, error: "Missing PKCE code verifier." };
  }

  const doFetch = typeof fetchFn === "function" ? fetchFn : aiFetch;
  const response = await doFetch(OPENROUTER_KEYS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: cleanCode,
      code_verifier: cleanVerifier,
      code_challenge_method: "S256",
    }),
  });

  const rawText = typeof response.text === "function" ? await response.text() : "";
  let data = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const message =
      data?.error?.message ||
      (typeof data?.error === "string" ? data.error : "") ||
      data?.message ||
      response.statusText ||
      `OpenRouter key exchange failed (HTTP ${response.status}).`;
    return {
      ok: false,
      status: Number(response.status || 0),
      error: message,
    };
  }

  const apiKey = typeof data?.key === "string" ? data.key.trim() : "";
  if (!apiKey) {
    return {
      ok: false,
      status: Number(response.status || 0),
      error: "OpenRouter response did not include an API key.",
    };
  }

  const session = getStorage("session");
  try {
    session?.removeItem(OPENROUTER_VERIFIER_KEY);
  } catch {
    // Ignore storage errors.
  }

  saveOpenRouterKey(apiKey, { remember, modelId: OPENROUTER_DEFAULT_MODEL });

  return {
    ok: true,
    apiKey,
    modelId: OPENROUTER_DEFAULT_MODEL,
  };
}

/**
 * Check `window.location.search` for an OpenRouter `?code=...` callback,
 * exchange it using the stored PKCE verifier, and cleanly strip `?code=` from the URL.
 * @param {{ remember?: boolean, fetchFn?: typeof fetch }} [options]
 * @returns {Promise<{ handled: boolean, ok?: boolean, apiKey?: string, modelId?: string, status?: number, error?: string }>}
 */
export async function handleOpenRouterCallbackFromUrl({ remember = false, fetchFn } = {}) {
  if (typeof window === "undefined" || !window.location) {
    return { handled: false };
  }

  const params = new URLSearchParams(window.location.search || "");
  const code = params.get("code");
  if (!code) {
    return { handled: false };
  }

  params.delete("code");
  const nextQuery = params.toString();
  const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}${
    window.location.hash || ""
  }`;
  if (window.history && typeof window.history.replaceState === "function") {
    try {
      window.history.replaceState(window.history.state, "", nextUrl);
    } catch {
      // Ignore history restrictions.
    }
  }

  const session = getStorage("session");
  let verifier = "";
  try {
    verifier = session?.getItem(OPENROUTER_VERIFIER_KEY) || "";
  } catch {
    verifier = "";
  }

  if (!verifier) {
    return {
      handled: true,
      ok: false,
      status: 400,
      error: "Missing PKCE code verifier in session storage. Please start sign-in again.",
    };
  }

  const result = await exchangeOpenRouterCode({
    code,
    codeVerifier: verifier,
    remember,
    fetchFn,
  });
  return { handled: true, ...result };
}

/**
 * List free OpenRouter models, always placing `openrouter/free` first.
 * Refreshes `GET /api/v1/models` and retains active `:free` tool-capable models.
 * @param {{ apiKey?: string, fetchFn?: typeof fetch }} [options]
 * @returns {Promise<Array<{ id: string, name: string, contextLength: number, supportsTools: boolean }>>}
 */
export async function listOpenRouterFreeModels({ apiKey = "", fetchFn } = {}) {
  const defaultEntry = {
    id: OPENROUTER_DEFAULT_MODEL,
    name: "OpenRouter Free (Auto-Router)",
    contextLength: 0,
    supportsTools: true,
  };

  const doFetch = typeof fetchFn === "function" ? fetchFn : aiFetch;
  const headers = {};
  const token = typeof apiKey === "string" && apiKey.trim() ? apiKey.trim() : "";
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const response = await doFetch(OPENROUTER_MODELS_URL, {
      method: "GET",
      headers,
    });
    if (!response.ok) {
      return [defaultEntry];
    }
    const payload = await response.json();
    const rows = Array.isArray(payload?.data) ? payload.data : [];

    const seen = new Set([OPENROUTER_DEFAULT_MODEL]);
    const models = [defaultEntry];

    for (const row of rows) {
      const id = typeof row?.id === "string" ? row.id.trim() : "";
      if (!id || seen.has(id)) continue;
      if (!id.endsWith(":free")) continue;

      const supportedParams = Array.isArray(row?.supported_parameters)
        ? row.supported_parameters
        : null;
      const supportsTools =
        supportedParams === null ? true : supportedParams.includes("tools");
      if (!supportsTools) continue;

      seen.add(id);
      models.push({
        id,
        name: typeof row?.name === "string" && row.name.trim() ? row.name.trim() : id,
        contextLength: Number(row?.context_length || 0),
        supportsTools,
      });
    }

    return models;
  } catch {
    return [defaultEntry];
  }
}

function createHttpError(message, status, statusText = "", code = "") {
  const err = new Error(message);
  err.status = Number(status || 0);
  if (statusText) err.statusText = statusText;
  if (code) err.code = code;
  return err;
}

/**
 * Call OpenRouter OpenAI-compatible chat completions endpoint.
 * Attaches HTTP `status` on thrown errors so `classifyAiError` can categorize accurately.
 * @param {{
 *   model?: string,
 *   messages: Array<object>,
 *   tools?: Array<object>,
 *   stream?: boolean,
 *   signal?: AbortSignal,
 *   onToken?: (delta: string) => void,
 *   apiKey?: string,
 *   fetchFn?: typeof fetch,
 * }} params
 */
export async function runOpenRouterChat({
  model,
  messages,
  tools,
  stream = false,
  signal,
  onToken,
  apiKey,
  fetchFn,
} = {}) {
  const config = loadOpenRouterConfig();
  const resolvedKey =
    typeof apiKey === "string" && apiKey.trim() ? apiKey.trim() : config.apiKey;
  if (!resolvedKey) {
    throw createHttpError(
      "OpenRouter is not connected. Sign in with OpenRouter OAuth first.",
      401,
      "Unauthorized",
      "missing_api_key"
    );
  }

  const resolvedModel =
    typeof model === "string" && model.trim()
      ? model.trim()
      : config.modelId || OPENROUTER_DEFAULT_MODEL;

  const body = {
    model: resolvedModel,
    messages: Array.isArray(messages) ? messages : [],
    stream: Boolean(stream),
  };
  if (Array.isArray(tools) && tools.length > 0) {
    body.tools = tools;
  }

  const doFetch = typeof fetchFn === "function" ? fetchFn : aiFetch;
  const response = await doFetch(OPENROUTER_CHAT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resolvedKey}`,
      "Content-Type": "application/json",
      "X-Title": "langbuildX",
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const rawErr = typeof response.text === "function" ? await response.text() : "";
    let parsedErr = null;
    try {
      parsedErr = rawErr ? JSON.parse(rawErr) : null;
    } catch {
      parsedErr = null;
    }
    const message =
      parsedErr?.error?.message ||
      (typeof parsedErr?.error === "string" ? parsedErr.error : "") ||
      parsedErr?.message ||
      rawErr ||
      response.statusText ||
      `OpenRouter request failed (HTTP ${response.status}).`;
    const code = parsedErr?.error?.code ? String(parsedErr.error.code) : "";
    throw createHttpError(message, response.status, response.statusText || "", code);
  }

  // Handle streaming SSE response when a ReadableStream body is available.
  if (stream && response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let actualModel = resolvedModel;
    /** @type {Map<number, { id: string, type: string, function: { name: string, arguments: string } }>} */
    const toolMap = new Map();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payloadStr = trimmed.slice(5).trim();
        if (!payloadStr || payloadStr === "[DONE]") continue;
        let chunk;
        try {
          chunk = JSON.parse(payloadStr);
        } catch {
          continue;
        }
        if (chunk?.model) actualModel = chunk.model;
        const delta = chunk?.choices?.[0]?.delta;
        if (typeof delta?.content === "string" && delta.content) {
          content += delta.content;
          if (typeof onToken === "function") onToken(delta.content);
        }
        if (Array.isArray(delta?.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = Number(tc?.index ?? 0);
            const existing = toolMap.get(idx) || {
              id: "",
              type: "function",
              function: { name: "", arguments: "" },
            };
            if (tc?.id) existing.id = tc.id;
            if (tc?.type) existing.type = tc.type;
            if (tc?.function?.name) existing.function.name += tc.function.name;
            if (tc?.function?.arguments) {
              existing.function.arguments += tc.function.arguments;
            }
            toolMap.set(idx, existing);
          }
        }
      }
    }

    const toolCalls = Array.from(toolMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, entry]) => entry);

    return {
      ok: true,
      content,
      toolCalls,
      tool_calls: toolCalls,
      model: actualModel,
      raw: null,
    };
  }

  const rawText = typeof response.text === "function" ? await response.text() : "";
  const data = rawText ? JSON.parse(rawText) : {};
  const message = data?.choices?.[0]?.message || {};
  const content = typeof message.content === "string" ? message.content : "";
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];

  if (content && typeof onToken === "function") {
    onToken(content);
  }

  return {
    ok: true,
    content,
    toolCalls,
    tool_calls: toolCalls,
    model: typeof data?.model === "string" ? data.model : resolvedModel,
    raw: data,
  };
}
