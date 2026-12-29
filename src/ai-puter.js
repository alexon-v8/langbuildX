// Zero-dependency ES2022 wrapper for lazy-loaded Puter.js v2 AI & Auth.
// IMPORTANT: Never add a static <script src="https://js.puter.com/v2/"> tag to index.html.

export const PUTER_SDK_URL = "https://js.puter.com/v2/";
export const PUTER_SESSION_FLAG_KEY = "langbuildx_puter_signed_in_v2";

export const CURATED_PUTER_MODELS = Object.freeze([
  "deepseek/deepseek-v4-pro",
  "anthropic/claude-opus-5-5",
  "openai/gpt-5.5",
  "google/gemini-3.8-flash",
  "z-ai/glm-5.4",
]);

let inFlightLoadPromise = null;

function getStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function setSessionFlag(signedIn) {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (signedIn) {
      storage.setItem(PUTER_SESSION_FLAG_KEY, "1");
    } else {
      storage.removeItem(PUTER_SESSION_FLAG_KEY);
    }
  } catch {
    // Ignore storage quota or restricted WebView errors.
  }
}

function isOnline() {
  const nav = globalThis.navigator;
  if (!nav || typeof nav.onLine !== "boolean") return true;
  return nav.onLine;
}

function createAbortError(message = "Puter chat request aborted.") {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function extractProviderErrorMessage(payload) {
  if (!payload || typeof payload !== "object") return null;

  const errorField =
    payload.error ??
    (payload.type === "error" ? payload.message ?? payload : null) ??
    payload.message?.error;

  if (!errorField) return null;

  if (typeof errorField === "string") return errorField;
  if (typeof errorField === "object") {
    return (
      errorField.message ||
      errorField.error?.message ||
      errorField.code ||
      JSON.stringify(errorField)
    );
  }
  return String(errorField);
}

function extractErrorCode(err) {
  if (!err) return "";
  if (typeof err === "string") return err.toLowerCase();
  const candidates = [
    err.code,
    err.error,
    err.error_code,
    err.type,
    err.name,
    err.message,
  ];
  return candidates
    .filter((v) => typeof v === "string" && v.length > 0)
    .join(" ")
    .toLowerCase();
}

export function mapPuterAuthError(err) {
  const raw = extractErrorCode(err);
  const rawMessage =
    typeof err === "string"
      ? err
      : err?.message || err?.error || "Unknown Puter sign-in error.";

  let friendlyMessage;
  if (!isOnline() || raw.includes("offline") || raw.includes("network")) {
    friendlyMessage =
      "You appear to be offline, so Puter Cloud sign-in is unavailable. Switch to Offline Gemma 4 or connect to the internet and try again.";
  } else if (raw.includes("popup_blocked")) {
    friendlyMessage =
      "The Puter sign-in popup was blocked by your browser or WebView. Allow popups for this app, or switch to Offline Gemma 4 / a Custom API provider.";
  } else if (raw.includes("auth_window_closed")) {
    friendlyMessage =
      "The Puter sign-in window was closed before signing in finished. Try again when ready, or use Offline Gemma 4 / a Custom API provider.";
  } else if (raw.includes("not_available_in_app")) {
    friendlyMessage =
      "Puter popup sign-in is not available inside this app WebView. Use Offline Gemma 4 or configure a Custom API key as a fallback.";
  } else if (raw.includes("webview") || raw.includes("popup")) {
    friendlyMessage =
      "Sign-in could not complete in this restricted WebView. Switch to Offline Gemma 4 or a Custom API provider as a fallback.";
  } else {
    friendlyMessage = `Puter sign-in failed: ${rawMessage}. If popup auth cannot complete on this device, switch to Offline Gemma 4 or a Custom API provider.`;
  }

  const mapped = new Error(friendlyMessage);
  mapped.cause = err;
  if (err && typeof err === "object" && err.code) {
    mapped.code = err.code;
  }
  return mapped;
}

export function hasPriorPuterSession() {
  const storage = getStorage();
  if (!storage) return false;
  try {
    return storage.getItem(PUTER_SESSION_FLAG_KEY) === "1";
  } catch {
    return false;
  }
}

export function shouldAutoRestorePuter() {
  return Boolean(globalThis.navigator?.onLine && hasPriorPuterSession());
}

export function loadPuterSDK({ timeoutMs = 15000 } = {}) {
  if (globalThis.puter) {
    return Promise.resolve(globalThis.puter);
  }

  if (globalThis.navigator?.onLine === false) {
    return Promise.reject(
      new Error(
        "Cannot load Puter Cloud SDK while offline. Switch to Offline Gemma 4 or reconnect to the internet."
      )
    );
  }

  if (inFlightLoadPromise) {
    return inFlightLoadPromise;
  }

  const doc = globalThis.document;
  if (!doc || typeof doc.createElement !== "function" || !doc.head) {
    return Promise.reject(
      new Error(
        "Puter Cloud SDK cannot be loaded in this environment (document unavailable)."
      )
    );
  }

  inFlightLoadPromise = new Promise((resolve, reject) => {
    const script = doc.createElement("script");
    script.src = PUTER_SDK_URL;
    script.async = true;

    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
    };

    const fail = (message) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (script.parentNode) {
        script.parentNode.removeChild(script);
      }
      inFlightLoadPromise = null;
      reject(new Error(message));
    };

    const timer = setTimeout(() => {
      fail(
        `Timed out loading Puter Cloud SDK after ${timeoutMs}ms. Check your connection or switch to Offline Gemma 4.`
      );
    }, timeoutMs);

    script.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (globalThis.puter) {
        resolve(globalThis.puter);
      } else {
        inFlightLoadPromise = null;
        reject(
          new Error(
            "Puter Cloud SDK script loaded, but global puter object was not initialized."
          )
        );
      }
    };

    script.onerror = () => {
      fail(
        "Failed to load Puter Cloud SDK from js.puter.com. Check your connection/CSP or switch to Offline Gemma 4."
      );
    };

    doc.head.appendChild(script);
  });

  return inFlightLoadPromise;
}

/**
 * Initiates Puter sign-in. MUST be called directly from a user click handler
 * so popup blockers do not suppress the auth window.
 */
export async function signInWithPuter() {
  let puter;
  try {
    puter = await loadPuterSDK();
  } catch (err) {
    throw mapPuterAuthError(err);
  }

  try {
    const result = await puter.auth.signIn();
    setSessionFlag(true);
    return result;
  } catch (err) {
    throw mapPuterAuthError(err);
  }
}

export function isPuterSignedIn() {
  const fn = globalThis.puter?.auth?.isSignedIn;
  if (typeof fn !== "function") return false;
  try {
    return Boolean(fn.call(globalThis.puter.auth));
  } catch {
    return false;
  }
}

export async function getPuterUser() {
  if (!isPuterSignedIn()) return null;
  const fn = globalThis.puter?.auth?.getUser;
  if (typeof fn !== "function") return null;
  try {
    return (await fn.call(globalThis.puter.auth)) ?? null;
  } catch {
    return null;
  }
}

export async function signOutPuter() {
  setSessionFlag(false);
  const fn = globalThis.puter?.auth?.signOut;
  if (typeof fn === "function") {
    try {
      await fn.call(globalThis.puter.auth);
    } catch {
      // Session flag is already cleared.
    }
  }
}

function normalizeModelId(entry) {
  if (typeof entry === "string") return entry.trim();
  if (entry && typeof entry === "object") {
    const id = entry.id ?? entry.name;
    if (typeof id === "string") return id.trim();
  }
  return "";
}

export async function listPuterModels() {
  const merged = [];
  const seen = new Set();
  const pushUnique = (id) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    merged.push(id);
  };

  for (const model of CURATED_PUTER_MODELS) {
    pushUnique(model);
  }

  try {
    const puter = await loadPuterSDK();
    if (typeof puter?.ai?.listModels !== "function") {
      return merged;
    }
    const remote = await puter.ai.listModels();
    const entries = Array.isArray(remote)
      ? remote
      : Array.isArray(remote?.models)
        ? remote.models
        : Array.isArray(remote?.data)
          ? remote.data
          : [];
    for (const entry of entries) {
      pushUnique(normalizeModelId(entry));
    }
  } catch {
    // Fall back cleanly to curated defaults.
  }

  return merged;
}

function extractTextFromContent(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          return part.text ?? part.content ?? "";
        }
        return "";
      })
      .join("");
  }
  return "";
}

function extractToolCalls(payload) {
  if (!payload || typeof payload !== "object") return [];
  if (Array.isArray(payload.message?.tool_calls)) return payload.message.tool_calls;
  if (Array.isArray(payload.tool_calls)) return payload.tool_calls;
  if (Array.isArray(payload.delta?.tool_calls)) return payload.delta.tool_calls;
  return [];
}

function extractChunkText(chunk) {
  if (typeof chunk === "string") return chunk;
  if (!chunk || typeof chunk !== "object") return "";
  if (typeof chunk.text === "string") return chunk.text;
  if (typeof chunk.delta?.text === "string") return chunk.delta.text;
  if (typeof chunk.delta?.content === "string") return chunk.delta.content;
  const msgContent = extractTextFromContent(chunk.message?.content);
  if (msgContent) return msgContent;
  return extractTextFromContent(chunk.content);
}

function raceWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());

  return new Promise((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

export async function runPuterChat({
  model,
  messages,
  tools,
  stream = false,
  signal,
  onToken,
} = {}) {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const puter = await raceWithAbort(loadPuterSDK(), signal);

  if (signal?.aborted) {
    throw createAbortError();
  }

  if (!puter?.ai || typeof puter.ai.chat !== "function") {
    throw new Error("Puter AI chat API is unavailable.");
  }

  puter.ai.normalize = true;

  const options = {
    model,
    stream: Boolean(stream),
    normalize: true,
  };
  if (tools !== undefined) {
    options.tools = tools;
  }

  const res = await raceWithAbort(puter.ai.chat(messages, options), signal);

  if (signal?.aborted) {
    throw createAbortError();
  }

  const topLevelError = extractProviderErrorMessage(res);
  if (topLevelError) {
    throw new Error(`Puter AI error: ${topLevelError}`);
  }

  if (stream && res && typeof res[Symbol.asyncIterator] === "function") {
    let text = "";
    const toolCalls = [];
    const rawChunks = [];

    for await (const chunk of res) {
      if (signal?.aborted) {
        throw createAbortError();
      }
      const chunkError = extractProviderErrorMessage(chunk);
      if (chunkError) {
        throw new Error(`Puter AI stream error: ${chunkError}`);
      }
      rawChunks.push(chunk);
      const delta = extractChunkText(chunk);
      if (delta) {
        text += delta;
        if (typeof onToken === "function") {
          onToken(delta, chunk);
        }
      }
      const chunkToolCalls = extractToolCalls(chunk);
      if (chunkToolCalls.length > 0) {
        toolCalls.push(...chunkToolCalls);
      }
    }

    return {
      ok: true,
      text,
      toolCalls,
      raw: rawChunks,
      model,
    };
  }

  const text =
    extractChunkText(res) ||
    extractTextFromContent(res?.message?.content) ||
    "";
  const toolCalls = extractToolCalls(res);

  return {
    ok: true,
    text,
    toolCalls,
    raw: res,
    model,
  };
}
