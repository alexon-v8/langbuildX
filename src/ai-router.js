/**
 * langbuildX — 3-Tier Active Brain Router & Silent Local Auto-Discovery
 * Strictly zero-dependency ES2022 module.
 *
 * Tiers:
 *   1. "builtin" — Tier 0 Built-In Instant Auto-AI (0 MB, 100% offline, default)
 *   2. "local"   — Auto-discovered local OpenAI-compatible server (llama-server / Ollama / LM Studio)
 *   3. "custom"  — User-configured OpenAI-compatible API endpoint
 */

import { fetchModels } from "./ai-connector.js";
import { runArchitectAgent } from "./ai-agent.js";
import { runBuiltinAutoAI } from "./ai-builtin.js";

export const BRAIN_STORAGE_KEY = "langbuildx_active_brain_v1";

export const VALID_BRAINS = Object.freeze(["builtin", "local", "custom"]);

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

/**
 * Load the persisted active brain selection.
 * Strictly defaults to "builtin" on fresh load or corrupt/invalid value.
 * @returns {"builtin" | "local" | "custom"}
 */
export function loadActiveBrain() {
  const store = getLocalStorage();
  if (!store) return "builtin";
  try {
    const raw = store.getItem(BRAIN_STORAGE_KEY);
    if (raw && VALID_BRAINS.includes(raw)) {
      return raw;
    }
  } catch {
    // Ignore storage read errors.
  }
  return "builtin";
}

/**
 * Persist the active brain selection.
 * @param {"builtin" | "local" | "custom"} brain
 * @returns {boolean}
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
 * Silently probe local OpenAI-compatible servers in parallel.
 * Never logs console noise and never throws.
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<Array<{ baseUrl: string, modelId: string, models: Array<{ id: string, label: string }>, latencyMs: number }>>}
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
 * Route an AI Architect request through the active brain tier.
 */
export async function runWithActiveBrain({
  brain = "builtin",
  prompt,
  currentIR,
  engineConfig,
  localServer,
  signal,
  onStep,
} = {}) {
  const active = VALID_BRAINS.includes(brain) ? brain : "builtin";

  if (active === "builtin") {
    return runBuiltinAutoAI({ prompt, currentIR, onStep });
  }

  if (active === "local") {
    const baseUrl = typeof localServer?.baseUrl === "string" ? localServer.baseUrl.trim() : "";
    const modelId = typeof localServer?.modelId === "string" ? localServer.modelId.trim() : "";
    if (!baseUrl || !modelId) {
      return {
        ok: false,
        aborted: false,
        attempt: 0,
        error:
          "No local AI server is running or selected. Start llama-server, Ollama, or LM Studio and click Refresh, or switch back to Auto-AI (Offline).",
        lastDetails: "",
      };
    }
    return runArchitectAgent({
      prompt,
      currentIR,
      engineConfig: { baseUrl, modelId, apiKey: "" },
      signal,
      onStep,
    });
  }

  // active === "custom"
  return runArchitectAgent({
    prompt,
    currentIR,
    engineConfig,
    signal,
    onStep,
  });
}

/**
 * Format crisp pill label for the active brain.
 */
export function formatBrainLabel({ brain = "builtin", localServer = null, engineConfig = null } = {}) {
  const active = VALID_BRAINS.includes(brain) ? brain : "builtin";
  if (active === "local") {
    const modelId = typeof localServer?.modelId === "string" ? localServer.modelId.trim() : "";
    return modelId ? `🧠 Local: ${modelId}` : "🧠 Local Server";
  }
  if (active === "custom") {
    return "☁️ Custom API";
  }
  return "⚡ Auto-AI (Offline)";
}
