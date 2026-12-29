/**
 * langbuildX — Offline Gemma 4 (LiteRT-LM) Engine & OPFS Model Cache
 * Zero-dependency ES2022 module.
 *
 * Design guarantees:
 * - Never loads @litert-lm/core automatically on boot (strictly lazy).
 * - Streams local .litertlm imports via file.stream().getReader() into OPFS
 *   so multi-GB files never exhaust tab memory (never calls file.arrayBuffer()).
 * - Gracefully degrades when crossOriginIsolated === false (e.g. GitHub Pages)
 *   with a clear plain-English warning instead of crashing.
 * - Never fabricates AI responses when no model/runtime is loaded.
 */

import { aiFetch, getManagedLlamaStatus, isNative } from "./platform.js";

export const OPFS_DIR_NAME = "langbuildx-models";
export const CACHE_META_KEY = "langbuildx_gemma_cache_v2";
const VENDORD_LITERT_PATH = "./vendor/litert-lm/index.js";
const CDN_LITERT_URL = "https://esm.sh/@litert-lm/core";

/**
 * Curated offline Gemma 4 model catalog.
 */
export const GEMMA_MODELS = Object.freeze({
  "gemma-4-E2B": Object.freeze({
    id: "gemma-4-E2B",
    name: "Gemma 4 E2B (Recommended)",
    repo: "hf://litert-community/gemma-4-E2B-it-litert-lm",
    approxSizeGB: 2.5,
    minRamGB: 4,
    recommended: true,
  }),
  "gemma-4-E4B": Object.freeze({
    id: "gemma-4-E4B",
    name: "Gemma 4 E4B (Higher Quality)",
    repo: "hf://litert-community/gemma-4-E4B-it-litert-lm",
    approxSizeGB: 3.5,
    minRamGB: 8,
    recommended: false,
  }),
});

let cachedLiteRtModule = null;
let activeLiteRtEngine = null;
let activeLiteRtModelId = null;

function createAbortError(message = "The operation was aborted.") {
  if (typeof DOMException === "function") {
    return new DOMException(message, "AbortError");
  }
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function getSafeStorage() {
  try {
    return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function readCacheMetadata() {
  const storage = getSafeStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(CACHE_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeCacheMetadata(meta) {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(CACHE_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore quota or private-browsing storage failures.
  }
}

function sanitizeModelId(modelId) {
  return String(modelId || "gemma-4-E2B")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "gemma-4-E2B";
}

function modelFileName(modelId) {
  const clean = sanitizeModelId(modelId);
  return clean.endsWith(".litertlm") ? clean : `${clean}.litertlm`;
}

function resolveDownloadUrl(modelId, explicitUrl) {
  if (typeof explicitUrl === "string" && explicitUrl.trim()) {
    return explicitUrl.trim();
  }
  const spec = GEMMA_MODELS[modelId];
  if (!spec) {
    throw new Error(`Unknown Gemma model ID: "${modelId}".`);
  }
  // Convert hf://<org>/<repo> to a standard Hugging Face resolve URL.
  const hfPath = spec.repo.replace(/^hf:\/\//, "");
  return `https://huggingface.co/${hfPath}/resolve/main/model.litertlm`;
}

function hasOpfsSupport() {
  return Boolean(
    globalThis.navigator?.storage &&
      typeof globalThis.navigator.storage.getDirectory === "function"
  );
}

async function getModelsDirectory(create = false) {
  if (!hasOpfsSupport()) {
    throw new Error(
      "Origin Private File System (OPFS) is unavailable in this browser. Use a modern Chromium/Firefox/Safari browser over HTTPS or the Tauri Desktop app to store offline models."
    );
  }
  const root = await globalThis.navigator.storage.getDirectory();
  return root.getDirectoryHandle(OPFS_DIR_NAME, { create });
}

/**
 * Inspect device capabilities for running Gemma 4 offline in the browser or desktop app.
 * Never throws; degrades gracefully on restricted or non-isolated hosts (e.g. GitHub Pages).
 */
export async function checkOfflineHardware() {
  const nav = globalThis.navigator || {};
  const crossOriginIsolated = Boolean(globalThis.crossOriginIsolated);
  const deviceMemoryGB =
    typeof nav.deviceMemory === "number" && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;
  const opfsAvailable = hasOpfsSupport();

  let hasWebGPU = false;
  let gpuAdapterName = null;

  if (nav.gpu && typeof nav.gpu.requestAdapter === "function") {
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        hasWebGPU = true;
        if (typeof adapter.info?.description === "string" && adapter.info.description.trim()) {
          gpuAdapterName = adapter.info.description.trim();
        } else if (typeof adapter.info?.device === "string" && adapter.info.device.trim()) {
          gpuAdapterName = adapter.info.device.trim();
        } else if (typeof adapter.name === "string" && adapter.name.trim()) {
          gpuAdapterName = adapter.name.trim();
        } else {
          gpuAdapterName = "WebGPU Adapter";
        }
      }
    } catch {
      hasWebGPU = false;
      gpuAdapterName = null;
    }
  }

  let isolationWarning = null;
  if (!crossOriginIsolated) {
    isolationWarning =
      "This page is not cross-origin isolated (missing COOP/COEP headers, common on static hosts like GitHub Pages). Browser WASM inference runs in slower single-threaded/degraded mode without SharedArrayBuffer. For full multi-threaded speed, use the Tauri Desktop app with native litert-lm or llama-server.";
  }

  const recommendedModelId = "gemma-4-E2B";
  let e4bAdvisory;
  if (deviceMemoryGB !== null && deviceMemoryGB < 8) {
    e4bAdvisory = `Your device reports ${deviceMemoryGB} GB RAM. Gemma 4 E4B (~3.5 GB, 8 GB RAM recommended) may run out of memory; prefer Gemma 4 E2B.`;
  } else if (deviceMemoryGB !== null && deviceMemoryGB >= 8) {
    e4bAdvisory = `Your device reports ${deviceMemoryGB} GB RAM, which meets Gemma 4 E4B's 8 GB guideline${hasWebGPU ? " with WebGPU acceleration" : ""}.`;
  } else {
    e4bAdvisory =
      "Browser did not report device RAM. Start with Gemma 4 E2B (Recommended) before trying Gemma 4 E4B (~3.5 GB).";
  }

  return {
    hasWebGPU,
    gpuAdapterName,
    deviceMemoryGB,
    crossOriginIsolated,
    isolationWarning,
    isNative,
    recommendedModelId,
    e4bAdvisory,
    opfsAvailable,
  };
}

/**
 * Lazily load @litert-lm/core only when explicitly requested by the user.
 * Tries local vendored copy first, then CDN ESM import if online.
 * Never runs automatically on boot.
 */
export async function loadLiteRtModule() {
  if (cachedLiteRtModule) {
    return cachedLiteRtModule;
  }

  // 1. Prefer locally vendored module when bundled.
  try {
    const localMod = await import(/* @vite-ignore */ VENDORD_LITERT_PATH);
    if (localMod) {
      cachedLiteRtModule = localMod;
      return localMod;
    }
  } catch {
    // Fall through to CDN import if online.
  }

  const isOnline = globalThis.navigator?.onLine !== false;
  if (!isOnline) {
    throw new Error(
      "LiteRT-LM runtime is not vendored locally and the device is offline. Reconnect to download @litert-lm/core or use the Tauri Desktop native backend."
    );
  }

  // 2. Dynamic ESM import from CDN.
  try {
    const remoteMod = await import(/* @vite-ignore */ CDN_LITERT_URL);
    if (!remoteMod) {
      throw new Error("Module returned empty export.");
    }
    cachedLiteRtModule = remoteMod;
    return remoteMod;
  } catch (err) {
    const isolationHint = globalThis.crossOriginIsolated
      ? ""
      : " Note: This host is not cross-origin isolated (COOP/COEP headers missing), so multi-threaded WASM is unavailable.";
    const detail = err?.message ? ` (${err.message})` : "";
    throw new Error(
      `Failed to load @litert-lm/core runtime${detail}.${isolationHint} You can still run Gemma 4 natively via Tauri Desktop (litert-lm / llama-server).`
    );
  }
}

/**
 * Optional hook for registering a pre-initialized LiteRT-LM engine instance.
 */
export function setActiveLiteRtEngine(engine, modelId = "gemma-4-E2B") {
  activeLiteRtEngine = engine || null;
  activeLiteRtModelId = engine ? modelId : null;
}

/**
 * List cached .litertlm models stored in OPFS plus saved metadata.
 * Safe to call when OPFS is unavailable.
 */
export async function getCachedGemmaModels() {
  const meta = readCacheMetadata();
  if (!hasOpfsSupport()) {
    return [];
  }

  let dir;
  try {
    dir = await getModelsDirectory(false);
  } catch {
    return [];
  }

  const entries = [];
  try {
    if (typeof dir.entries === "function") {
      for await (const [name, handle] of dir.entries()) {
        if (handle?.kind !== "file" || !name.toLowerCase().endsWith(".litertlm")) {
          continue;
        }
        let sizeBytes = 0;
        let lastModified = null;
        try {
          const file = await handle.getFile();
          sizeBytes = Number(file.size) || 0;
          lastModified = typeof file.lastModified === "number" ? file.lastModified : null;
        } catch {
          // Keep entry even if getFile fails.
        }
        const inferredId = name.replace(/\.litertlm$/i, "");
        const savedMeta = meta[inferredId] || meta[name] || {};
        entries.push({
          modelId: savedMeta.modelId || inferredId,
          fileName: name,
          sizeBytes: sizeBytes || Number(savedMeta.sizeBytes) || 0,
          source: savedMeta.source || "opfs",
          cachedAt: savedMeta.cachedAt || lastModified || null,
          originalName: savedMeta.originalName || name,
        });
      }
    }
  } catch {
    return [];
  }

  return entries;
}

/**
 * Import a user-selected local .litertlm file into OPFS using streaming I/O.
 * CRITICAL: Streams via file.stream().getReader() chunk-by-chunk into OPFS;
 * NEVER calls file.arrayBuffer().
 */
export async function importLocalLitertlm(file, { modelId, onProgress, signal } = {}) {
  if (!file || typeof file.stream !== "function") {
    throw new Error("Invalid file provided. Expected a File/Blob with streaming support.");
  }
  if (signal?.aborted) {
    throw createAbortError("Model import was cancelled before starting.");
  }

  const targetModelId = sanitizeModelId(
    modelId || String(file.name || "gemma-4-E2B").replace(/\.litertlm$/i, "")
  );
  const targetFileName = modelFileName(targetModelId);
  const totalBytes = typeof file.size === "number" && file.size > 0 ? file.size : 0;

  const dir = await getModelsDirectory(true);
  const fileHandle = await dir.getFileHandle(targetFileName, { create: true });
  const writable = await fileHandle.createWritable();
  const reader = file.stream().getReader();

  let loadedBytes = 0;
  let aborted = false;

  const handleAbort = () => {
    aborted = true;
    Promise.resolve(reader.cancel()).catch(() => {});
  };

  if (signal) {
    signal.addEventListener("abort", handleAbort, { once: true });
  }

  try {
    while (true) {
      if (aborted || signal?.aborted) {
        throw createAbortError("Model import cancelled.");
      }

      const { done, value } = await reader.read();
      if (done) break;

      if (aborted || signal?.aborted) {
        throw createAbortError("Model import cancelled.");
      }

      await writable.write(value);
      const chunkLen = value?.byteLength ?? value?.length ?? 0;
      loadedBytes += chunkLen;

      if (typeof onProgress === "function") {
        const percent =
          totalBytes > 0 ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : null;
        onProgress({ loadedBytes, totalBytes, percent });
      }
    }

    await writable.close();

    const meta = readCacheMetadata();
    meta[targetModelId] = {
      modelId: targetModelId,
      fileName: targetFileName,
      sizeBytes: loadedBytes || totalBytes,
      source: "local-import",
      originalName: file.name || targetFileName,
      cachedAt: Date.now(),
    };
    writeCacheMetadata(meta);

    return {
      modelId: targetModelId,
      fileName: targetFileName,
      sizeBytes: loadedBytes || totalBytes,
      source: "local-import",
    };
  } catch (err) {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel errors during cleanup.
    }
    try {
      await writable.abort();
    } catch {
      // Ignore abort errors during cleanup.
    }
    try {
      if (typeof dir.removeEntry === "function") {
        await dir.removeEntry(targetFileName);
      }
    } catch {
      // Ignore cleanup errors if partial file was already removed.
    }
    throw err;
  } finally {
    if (signal) {
      signal.removeEventListener("abort", handleAbort);
    }
  }
}

/**
 * Download a Gemma 4 .litertlm model by streaming response.body.getReader() into OPFS.
 * Supports byte-level progress and clean AbortSignal cancellation.
 */
export async function downloadGemmaModel({ modelId = "gemma-4-E2B", url, onProgress, signal } = {}) {
  if (signal?.aborted) {
    throw createAbortError("Model download was cancelled before starting.");
  }

  const targetModelId = sanitizeModelId(modelId);
  const targetFileName = modelFileName(targetModelId);
  const downloadUrl = resolveDownloadUrl(modelId, url);

  if (!hasOpfsSupport()) {
    throw new Error(
      "Origin Private File System (OPFS) is unavailable in this browser. Cannot cache downloaded Gemma models locally."
    );
  }

  const dir = await getModelsDirectory(true);
  const response = await fetch(downloadUrl, { signal });
  if (!response.ok) {
    throw new Error(
      `Failed to download ${targetModelId}: HTTP ${response.status} ${response.statusText || ""}`.trim()
    );
  }
  if (!response.body || typeof response.body.getReader !== "function") {
    throw new Error("Download response does not support streaming.");
  }

  const contentLengthHeader = response.headers?.get?.("content-length");
  const totalBytes = contentLengthHeader ? Number(contentLengthHeader) || 0 : 0;

  const fileHandle = await dir.getFileHandle(targetFileName, { create: true });
  const writable = await fileHandle.createWritable();
  const reader = response.body.getReader();

  let loadedBytes = 0;
  let aborted = false;

  const handleAbort = () => {
    aborted = true;
    Promise.resolve(reader.cancel()).catch(() => {});
  };

  if (signal) {
    signal.addEventListener("abort", handleAbort, { once: true });
  }

  try {
    while (true) {
      if (aborted || signal?.aborted) {
        throw createAbortError("Model download cancelled.");
      }

      const { done, value } = await reader.read();
      if (done) break;

      if (aborted || signal?.aborted) {
        throw createAbortError("Model download cancelled.");
      }

      await writable.write(value);
      loadedBytes += value?.byteLength ?? value?.length ?? 0;

      if (typeof onProgress === "function") {
        const percent =
          totalBytes > 0 ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : null;
        onProgress({ loadedBytes, totalBytes, percent });
      }
    }

    await writable.close();

    const meta = readCacheMetadata();
    meta[targetModelId] = {
      modelId: targetModelId,
      fileName: targetFileName,
      sizeBytes: loadedBytes,
      source: "download",
      url: downloadUrl,
      cachedAt: Date.now(),
    };
    writeCacheMetadata(meta);

    return {
      modelId: targetModelId,
      fileName: targetFileName,
      sizeBytes: loadedBytes,
      source: "download",
    };
  } catch (err) {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel errors during cleanup.
    }
    try {
      await writable.abort();
    } catch {
      // Ignore abort errors during cleanup.
    }
    try {
      if (typeof dir.removeEntry === "function") {
        await dir.removeEntry(targetFileName);
      }
    } catch {
      // Ignore cleanup errors.
    }
    throw err;
  } finally {
    if (signal) {
      signal.removeEventListener("abort", handleAbort);
    }
  }
}

/**
 * Remove a cached Gemma model from OPFS and delete its metadata entry.
 */
export async function deleteCachedGemmaModel(modelId) {
  const targetModelId = sanitizeModelId(modelId);
  const targetFileName = modelFileName(targetModelId);

  let removedFile = false;
  if (hasOpfsSupport()) {
    try {
      const dir = await getModelsDirectory(false);
      if (typeof dir.removeEntry === "function") {
        await dir.removeEntry(targetFileName);
        removedFile = true;
      }
    } catch {
      removedFile = false;
    }
  }

  const meta = readCacheMetadata();
  const hadMeta = Boolean(meta[targetModelId] || meta[modelId]);
  delete meta[targetModelId];
  delete meta[modelId];
  writeCacheMetadata(meta);

  if (activeLiteRtModelId === targetModelId || activeLiteRtModelId === modelId) {
    activeLiteRtEngine = null;
    activeLiteRtModelId = null;
  }

  return { removed: removedFile || hadMeta, modelId: targetModelId, fileName: targetFileName };
}

function normalizeToolCallEntry(entry, index) {
  if (!entry || typeof entry !== "object") return null;

  // OpenAI-style { id?, type?, function: { name, arguments } }
  const fnObj = entry.function && typeof entry.function === "object" ? entry.function : entry;
  const name = typeof fnObj.name === "string" ? fnObj.name.trim() : "";
  if (!name) return null;

  let args = fnObj.arguments;
  if (typeof args === "string") {
    try {
      args = JSON.parse(args);
    } catch {
      return null;
    }
  }
  if (args === undefined || args === null) {
    args = {};
  }
  if (typeof args !== "object" || Array.isArray(args)) {
    return null;
  }

  return {
    id: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : `call_${index + 1}`,
    name,
    arguments: args,
  };
}

function extractJsonCandidates(text) {
  const candidates = [];
  const src = String(text || "");

  // 1. Fenced code blocks (```json ... ``` or ``` ... ```)
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match;
  while ((match = fenceRegex.exec(src)) !== null) {
    const inner = match[1].trim();
    if (inner.startsWith("{") || inner.startsWith("[")) {
      candidates.push(inner);
    }
  }

  // 2. Full trimmed string if it looks like JSON
  const trimmed = src.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    candidates.push(trimmed);
  }

  // 3. Balanced top-level JSON object snippets inside prose
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        candidates.push(src.slice(start, i + 1));
        start = -1;
      } else if (depth < 0) {
        depth = 0;
        start = -1;
      }
    }
  }

  return candidates;
}

/**
 * Strict JSON tool-call extraction fallback for small (2B/4B) offline models.
 * Extracts either `{ "tool_calls": [...] }` or `{ "name": ..., "arguments": ... }`
 * from plain text or fenced JSON blocks.
 *
 * @param {string} text
 * @returns {Array<{ id: string, name: string, arguments: Record<string, any> }>}
 */
export function parseToolCallsFromText(text) {
  if (typeof text !== "string" || !text.trim()) {
    return [];
  }

  const candidates = extractJsonCandidates(text);
  for (const raw of candidates) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }

    if (Array.isArray(parsed)) {
      const calls = parsed.map(normalizeToolCallEntry).filter(Boolean);
      if (calls.length > 0) return calls;
      continue;
    }

    if (parsed && typeof parsed === "object") {
      if (Array.isArray(parsed.tool_calls)) {
        const calls = parsed.tool_calls.map(normalizeToolCallEntry).filter(Boolean);
        if (calls.length > 0) return calls;
        continue;
      }
      const single = normalizeToolCallEntry(parsed, 0);
      if (single) {
        return [single];
      }
    }
  }

  return [];
}

function buildPromptFromMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return "";
  return messages
    .map((m) => {
      const role = m?.role || "user";
      const content = typeof m?.content === "string" ? m.content : JSON.stringify(m?.content ?? "");
      return `${role}: ${content}`;
    })
    .join("\n\n");
}

/**
 * Run an offline Gemma 4 chat completion.
 * 1. Uses the loaded LiteRT-LM engine (`createConversation()` + `sendMessageStreaming()`) if available.
 * 2. Otherwise, on Tauri Desktop with a healthy managed native backend, routes via `aiFetch`.
 * 3. Otherwise throws a clear, honest error explaining how to load/download Gemma 4 E2B or import a `.litertlm` file.
 */
export async function runOfflineGemmaChat({
  modelId = "gemma-4-E2B",
  messages = [],
  tools = [],
  signal,
  onToken,
} = {}) {
  if (signal?.aborted) {
    throw createAbortError("Offline chat request was cancelled.");
  }

  // Path 1: Loaded LiteRT-LM browser/WASM/WebGPU engine
  if (activeLiteRtEngine && typeof activeLiteRtEngine.createConversation === "function") {
    const conversation = await activeLiteRtEngine.createConversation(
      Array.isArray(tools) && tools.length > 0 ? { tools } : undefined
    );

    const onAbort = () => {
      if (typeof conversation?.cancel === "function") {
        Promise.resolve(conversation.cancel()).catch(() => {});
      }
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    let fullText = "";
    try {
      const prompt = buildPromptFromMessages(messages);
      if (typeof conversation.sendMessageStreaming === "function") {
        const stream = await conversation.sendMessageStreaming(prompt);
        for await (const chunk of stream) {
          if (signal?.aborted) {
            onAbort();
            throw createAbortError("Offline generation cancelled.");
          }
          const piece =
            typeof chunk === "string"
              ? chunk
              : typeof chunk?.text === "string"
                ? chunk.text
                : "";
          if (piece) {
            fullText += piece;
            if (typeof onToken === "function") onToken(piece);
          }
        }
      } else if (typeof conversation.sendMessage === "function") {
        const res = await conversation.sendMessage(prompt);
        fullText = typeof res === "string" ? res : typeof res?.text === "string" ? res.text : "";
        if (fullText && typeof onToken === "function") onToken(fullText);
      } else {
        throw new Error("Loaded LiteRT-LM conversation does not support sendMessageStreaming().");
      }
    } finally {
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
    }

    return {
      text: fullText,
      toolCalls: parseToolCallsFromText(fullText),
      modelId: activeLiteRtModelId || modelId,
      backend: "litert-lm-web",
    };
  }

  // Path 2: Tauri Desktop managed native backend (`litert-lm` / `llama-server`)
  if (isNative) {
    try {
      const status = await getManagedLlamaStatus();
      if (status?.running && typeof status?.port === "number") {
        const endpoint = `http://127.0.0.1:${status.port}/v1/chat/completions`;
        const payload = {
          model: status.model_id || modelId,
          messages,
          stream: false,
        };
        if (Array.isArray(tools) && tools.length > 0) {
          payload.tools = tools;
        }
        const resp = await aiFetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal,
        });
        if (!resp.ok) {
          const errText = await resp.text().catch(() => "");
          throw new Error(
            `Native backend returned HTTP ${resp.status}${errText ? `: ${errText.slice(0, 200)}` : ""}`
          );
        }
        const data = await resp.json();
        const choice = data?.choices?.[0];
        const text = typeof choice?.message?.content === "string" ? choice.message.content : "";
        const nativeToolCalls = Array.isArray(choice?.message?.tool_calls)
          ? choice.message.tool_calls.map(normalizeToolCallEntry).filter(Boolean)
          : [];
        const toolCalls = nativeToolCalls.length > 0 ? nativeToolCalls : parseToolCallsFromText(text);
        if (text && typeof onToken === "function") onToken(text);
        return {
          text,
          toolCalls,
          modelId: status.model_id || modelId,
          backend: "tauri-native",
        };
      }
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      throw new Error(
        `Failed to reach native local AI backend: ${err?.message || String(err)}. Check that your managed litert-lm or llama-server backend is running.`
      );
    }
  }

  // Path 3: Honest error when no offline runtime/model is loaded
  throw new Error(
    `Offline Gemma 4 runtime is not loaded for "${modelId}". Download Gemma 4 E2B, import a local .litertlm file, or start a native litert-lm / llama-server backend in the Tauri Desktop app.`
  );
}
