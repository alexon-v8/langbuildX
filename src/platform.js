/**
 * langbuildX — Cross-Platform Native Bridge
 * Zero-dependency ES2022 module.
 * Automatically detects Tauri v2 (desktop / Android) vs standard web browser.
 */

const hasTauri = typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
const userAgent = typeof navigator !== "undefined" ? (navigator.userAgent || "") : "";

/** @type {boolean} */
export const isNative = hasTauri;

/** @type {"web" | "desktop" | "android"} */
export const platform = hasTauri
  ? /Android/i.test(userAgent)
    ? "android"
    : "desktop"
  : "web";

function getInvoke() {
  if (typeof window === "undefined") return null;
  return window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke || null;
}

function normalizeHeaders(headers) {
  const out = {};
  if (!headers) return out;

  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    headers.forEach((value, key) => {
      out[key] = String(value);
    });
    return out;
  }

  if (Array.isArray(headers)) {
    for (const pair of headers) {
      if (Array.isArray(pair) && pair.length >= 2) {
        out[String(pair[0])] = String(pair[1]);
      }
    }
    return out;
  }

  if (typeof headers === "object") {
    for (const [key, value] of Object.entries(headers)) {
      if (value !== undefined && value !== null) {
        out[key] = String(value);
      }
    }
  }
  return out;
}

function createAbortError(message = "The operation was aborted.") {
  if (typeof DOMException === "function") {
    return new DOMException(message, "AbortError");
  }
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function inferMimeType(filename, extFilter) {
  if (extFilter && typeof extFilter.mimeType === "string" && extFilter.mimeType.trim()) {
    return extFilter.mimeType;
  }
  const lower = String(filename || "").toLowerCase();
  if (lower.endsWith(".json")) return "application/json;charset=utf-8";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html;charset=utf-8";
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript;charset=utf-8";
  return "text/plain;charset=utf-8";
}

function triggerBrowserDownload(filename, content, mimeType) {
  if (typeof document === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") {
    return false;
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup errors in restricted environments.
      }
    }, 1000);
  }
  return true;
}

/**
 * Save a text file via native Tauri dialog or browser Blob download fallback.
 * @param {string} filename
 * @param {string} content
 * @param {{ name?: string, extensions?: string[], mimeType?: string }} [extFilter]
 * @returns {Promise<{ saved: boolean, path: string | null, cancelled: boolean }>}
 */
export async function saveFile(
  filename,
  content,
  extFilter = { name: "File", extensions: ["txt"] }
) {
  const invoke = isNative ? getInvoke() : null;
  if (invoke) {
    const path = await invoke("save_file_dialog", {
      filename,
      content,
      filterName: extFilter?.name || "File",
      extensions: Array.isArray(extFilter?.extensions) ? extFilter.extensions : ["txt"],
    });
    return { saved: Boolean(path), path: path || null, cancelled: !path };
  }

  const mimeType = inferMimeType(filename, extFilter);
  const ok = triggerBrowserDownload(filename, content, mimeType);
  return { saved: ok, path: ok ? filename : null, cancelled: false };
}

/**
 * Open a text file via native Tauri dialog or temporary browser <input type="file">.
 * @param {{ name?: string, extensions?: string[] }} [extFilter]
 * @returns {Promise<{ name: string, path: string, content: string } | null>}
 */
export async function openFile(extFilter = { name: "JSON", extensions: ["json"] }) {
  const invoke = isNative ? getInvoke() : null;
  if (invoke) {
    const result = await invoke("open_file_dialog", {
      filterName: extFilter?.name || "JSON",
      extensions: Array.isArray(extFilter?.extensions) ? extFilter.extensions : ["json"],
    });
    if (!result) return null;
    return {
      name: typeof result.name === "string" ? result.name : "",
      path: typeof result.path === "string" ? result.path : "",
      content: typeof result.content === "string" ? result.content : "",
    };
  }

  if (typeof document === "undefined") {
    return null;
  }

  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.style.display = "none";
    const exts = Array.isArray(extFilter?.extensions) ? extFilter.extensions : [];
    if (exts.length > 0) {
      input.accept = exts.map((ext) => (ext.startsWith(".") ? ext : `.${ext}`)).join(",");
    }

    let settled = false;
    const cleanup = () => {
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }
    };
    const finish = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    input.addEventListener(
      "change",
      async () => {
        const file = input.files?.[0];
        if (!file) {
          finish(null);
          return;
        }
        try {
          const content = await file.text();
          finish({ name: file.name, path: file.name, content });
        } catch {
          finish(null);
        }
      },
      { once: true }
    );

    input.addEventListener(
      "cancel",
      () => {
        finish(null);
      },
      { once: true }
    );

    document.body.appendChild(input);
    input.click();
  });
}

let requestCounter = 0;

function createRequestId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  requestCounter += 1;
  return `req_${Date.now()}_${requestCounter}`;
}

/**
 * Perform an HTTP request for AI endpoints.
 * In Tauri native mode, routes through Rust reqwest command to bypass WebView CORS.
 * In browser mode, delegates directly to global fetch().
 * @param {string} url
 * @param {RequestInit} [options]
 * @returns {Promise<{ ok: boolean, status: number, statusText: string, text(): Promise<string>, json(): Promise<any> } | Response>}
 */
export async function aiFetch(url, options = {}) {
  const invoke = isNative ? getInvoke() : null;
  if (!invoke) {
    return fetch(url, options);
  }

  const signal = options?.signal;
  if (signal?.aborted) {
    throw createAbortError();
  }

  const requestId = createRequestId();
  const reqPromise = invoke("ai_http_request", {
    url,
    method: options.method || "GET",
    headers: normalizeHeaders(options.headers),
    body: typeof options.body === "string" ? options.body : null,
    requestId,
  });

  let onAbort = null;
  const raw = signal
    ? await new Promise((resolve, reject) => {
        onAbort = () => {
          invoke("cancel_ai_request", { requestId }).catch(() => {});
          reject(createAbortError());
        };
        signal.addEventListener("abort", onAbort, { once: true });
        reqPromise.then(resolve, reject);
      }).finally(() => {
        if (onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
      })
    : await reqPromise;

  const bodyText = typeof raw?.body === "string" ? raw.body : "";
  return {
    ok: Boolean(raw?.ok),
    status: Number(raw?.status ?? 0),
    statusText: typeof raw?.status_text === "string" ? raw.status_text : "",
    async text() {
      return bodyText;
    },
    async json() {
      return JSON.parse(bodyText);
    },
  };
}

/**
 * Probe a local AI server and return elapsed latency in ms.
 * @param {string} url
 * @returns {Promise<number>}
 */
export async function checkLocalServer(url) {
  const invoke = isNative ? getInvoke() : null;
  if (invoke) {
    return invoke("check_local_server", { url });
  }
  const start =
    typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
  await aiFetch(url, { method: "GET" });
  const end =
    typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
  return Math.max(0, Math.round(end - start));
}

/**
 * Listen for .lbx / .langpack.json files opened via OS file associations or CLI args.
 * In Tauri mode, subscribes to "open-langpack-file" and drains any pending cold-start file.
 * In browser mode, returns a no-op cleanup function.
 * @param {(file: { name: string, path: string, content: string }) => void} callback
 * @returns {() => void}
 */
export function listenOpenLangpack(callback) {
  if (!isNative || typeof callback !== "function") {
    return () => {};
  }

  let disposed = false;
  /** @type {(() => void) | null} */
  let unlistenFn = null;

  const deliver = (payload) => {
    if (disposed || !payload || typeof payload.content !== "string") return;
    callback({
      name: typeof payload.name === "string" ? payload.name : "",
      path: typeof payload.path === "string" ? payload.path : "",
      content: payload.content,
    });
  };

  const listen = typeof window !== "undefined" ? window.__TAURI__?.event?.listen : null;
  if (typeof listen === "function") {
    Promise.resolve(listen("open-langpack-file", (event) => deliver(event?.payload)))
      .then((unlisten) => {
        if (disposed) {
          if (typeof unlisten === "function") unlisten();
        } else if (typeof unlisten === "function") {
          unlistenFn = unlisten;
        }
      })
      .catch(() => {});
  }

  const invoke = getInvoke();
  if (invoke) {
    invoke("take_pending_open_file")
      .then((pending) => {
        if (pending) deliver(pending);
      })
      .catch(() => {});
  }

  return () => {
    disposed = true;
    if (unlistenFn) {
      unlistenFn();
      unlistenFn = null;
    }
  };
}

/**
 * Launch a local llama-server process (legacy Phase 5 stub; prefer startManagedLlama).
 * @param {string[]} _args
 * @returns {Promise<never>}
 */
export async function launchLlamaServer(_args) {
  throw new Error(
    "Managed local llama-server runtime is not yet available (arriving in Phase 8)."
  );
}

/**
 * Detect whether `litert-lm`, `llama-server`, or `ollama` binaries are available on PATH.
 * In browser mode, returns `{ litert_lm: false, llama_server: false, ollama: false }`.
 * @returns {Promise<{ litert_lm: boolean, llama_server: boolean, ollama: boolean }>}
 */
export async function detectLocalAiBinaries() {
  const invoke = isNative ? getInvoke() : null;
  if (!invoke) {
    return { litert_lm: false, llama_server: false, ollama: false };
  }
  const result = await invoke("detect_local_ai_binaries");
  return {
    litert_lm: Boolean(result?.litert_lm),
    llama_server: Boolean(result?.llama_server),
    ollama: Boolean(result?.ollama),
  };
}

/**
 * Start a managed desktop AI backend (`"llama-server"` or `"litert-lm"`) with strictly validated args.
 * In browser mode, returns a safe non-throwing unsupported status object.
 * @param {"llama-server" | "litert-lm"} backend
 * @param {string[]} args
 * @returns {Promise<{ pid: number | null, port: number | null, status: string, error?: string }>}
 */
export async function startManagedBackend(backend = "llama-server", args = []) {
  const invoke = isNative ? getInvoke() : null;
  if (!invoke) {
    return {
      pid: null,
      port: null,
      status: "unsupported",
      error: `Managed local ${backend} runtime is only available in the desktop app.`,
    };
  }
  const result = await invoke("start_managed_backend", {
    backend: String(backend),
    args: Array.isArray(args) ? args.map(String) : [],
  });
  return {
    pid: typeof result?.pid === "number" ? result.pid : null,
    port: typeof result?.port === "number" ? result.port : null,
    status: typeof result?.status === "string" ? result.status : "starting",
  };
}

/**
 * Start a managed desktop `llama-server` sidecar process with strictly validated args.
 * In browser mode, returns a safe non-throwing unsupported status object.
 * @param {string[]} args
 * @returns {Promise<{ pid: number | null, port: number | null, status: string, error?: string }>}
 */
export async function startManagedLlama(args = []) {
  const invoke = isNative ? getInvoke() : null;
  if (!invoke) {
    return {
      pid: null,
      port: null,
      status: "unsupported",
      error: "Managed local llama-server runtime is only available in the desktop app.",
    };
  }
  const result = await invoke("start_managed_llama", {
    args: Array.isArray(args) ? args.map(String) : [],
  });
  return {
    pid: typeof result?.pid === "number" ? result.pid : null,
    port: typeof result?.port === "number" ? result.port : null,
    status: typeof result?.status === "string" ? result.status : "starting",
  };
}

/**
 * Stop the currently tracked managed `llama-server` process, if any.
 * In browser mode, returns `{ stopped: false }`.
 * @returns {Promise<{ stopped: boolean }>}
 */
export async function stopManagedLlama() {
  const invoke = isNative ? getInvoke() : null;
  if (!invoke) {
    return { stopped: false };
  }
  const stopped = await invoke("stop_managed_llama");
  return { stopped: Boolean(stopped) };
}

/**
 * Query the current state and recent logs of the managed `llama-server` sidecar.
 * In browser mode, returns a safe non-running status object.
 * @returns {Promise<{ running: boolean, pid: number | null, port: number | null, model_id: string | null, logs: string[] }>}
 */
export async function getManagedLlamaStatus() {
  const invoke = isNative ? getInvoke() : null;
  if (!invoke) {
    return {
      running: false,
      pid: null,
      port: null,
      model_id: null,
      logs: [],
    };
  }
  const result = await invoke("get_managed_llama_status");
  return {
    running: Boolean(result?.running),
    pid: typeof result?.pid === "number" ? result.pid : null,
    port: typeof result?.port === "number" ? result.port : null,
    model_id: typeof result?.model_id === "string" ? result.model_id : null,
    logs: Array.isArray(result?.logs) ? result.logs.map(String) : [],
  };
}

/**
 * Start a one-shot local HTTP loopback listener (127.0.0.1:0) for OAuth PKCE callbacks.
 * Only available on Tauri Desktop; rejects with a clear message on web/Android.
 * @returns {Promise<string>} Loopback callback URL (e.g. `http://127.0.0.1:54321/callback`)
 */
export async function startOAuthLoopback() {
  if (!isNative || platform !== "desktop") {
    throw new Error("Desktop OAuth loopback is only available in the Tauri desktop app.");
  }
  const invoke = getInvoke();
  if (!invoke) {
    throw new Error("Tauri invoke bridge is unavailable.");
  }
  const callbackUrl = await invoke("start_oauth_loopback");
  if (typeof callbackUrl !== "string" || !callbackUrl.trim()) {
    throw new Error("Tauri loopback did not return a callback URL.");
  }
  return callbackUrl;
}

/**
 * Listen for `"oauth-callback"` events emitted by the Tauri desktop loopback listener.
 * Returns a no-op cleanup function on web or when no callback is provided.
 * @param {(payload: { code: string, provider: string }) => void} callback
 * @returns {() => void}
 */
export function listenOAuthCallback(callback) {
  if (!isNative || typeof callback !== "function") {
    return () => {};
  }

  let disposed = false;
  /** @type {(() => void) | null} */
  let unlistenFn = null;

  const listen = typeof window !== "undefined" ? window.__TAURI__?.event?.listen : null;
  if (typeof listen === "function") {
    Promise.resolve(
      listen("oauth-callback", (event) => {
        if (disposed) return;
        const payload = event?.payload;
        if (!payload || typeof payload.code !== "string") return;
        callback({
          code: payload.code,
          provider: typeof payload.provider === "string" ? payload.provider : "openrouter",
        });
      })
    )
      .then((unlisten) => {
        if (disposed) {
          if (typeof unlisten === "function") unlisten();
        } else if (typeof unlisten === "function") {
          unlistenFn = unlisten;
        }
      })
      .catch(() => {});
  }

  return () => {
    disposed = true;
    if (unlistenFn) {
      unlistenFn();
      unlistenFn = null;
    }
  };
}

