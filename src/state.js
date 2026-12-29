/**
 * langbuildX — Central Studio State, Pub/Sub & Persistence Store
 * Zero hardcoded languages/presets. Starts in blank-slate (`bundle: null`).
 */

import { saveWorkspaceStateNow, createDebouncedSaver } from "./storage.js";

export const STORAGE_WORKSPACE_MODE = "langbuildx_workspace_mode_v2";
export const STORAGE_THEME = "langbuildx_theme_v2";

export function readWorkspaceMode() {
  try {
    const v = localStorage.getItem(STORAGE_WORKSPACE_MODE);
    return v === "pro" || v === "simple" ? v : null;
  } catch {
    return null;
  }
}

export function writeWorkspaceMode(mode) {
  try {
    localStorage.setItem(STORAGE_WORKSPACE_MODE, mode === "pro" ? "pro" : "simple");
  } catch {}
}

export function readTheme() {
  try {
    const v = localStorage.getItem(STORAGE_THEME);
    return v === "vs-dark-plus" || v === "hc-light" || v === "soft-dark" ? v : "soft-dark";
  } catch {
    return "soft-dark";
  }
}

export function writeTheme(theme) {
  const safe = theme === "vs-dark-plus" || theme === "hc-light" ? theme : "soft-dark";
  try {
    localStorage.setItem(STORAGE_THEME, safe);
  } catch {}
  return safe;
}

const state = {
  /** Active dynamic language bundle ({ manifest, compilerCode, runtimeCode, tests, files }) or null on blank-slate launch */
  bundle: null,
  /** False when an external .lbx bundle is imported until user clicks Trust & Run */
  bundleTrusted: true,
  vfs: null,
  errorLine: null,
  activeLine: 1,
  hasRun: false,
  lastCompiled: null,
  lastAst: [],
  lastTokens: [],
  lastEnv: {},
  lastOutput: [],
  lastLogs: [],
  lastCanvasCommands: [],
  lastViews: [],
  hasTick: false,
  hasAction: false,
  workspaceMode: "simple",
  theme: "soft-dark",
  breakpoints: new Set(),
  debugSession: null,
  leftPct: 28,
  rightPct: 32,
  brain: "auto",
  isOnline: typeof navigator !== "undefined" ? navigator.onLine !== false : true,
  puter: {
    signedIn: false,
    user: null,
    model: "google/gemini-3.8-flash",
    models: [],
    loading: false,
  },
  openrouter: {
    connected: false,
    apiKey: "",
    model: "openrouter/free",
    remember: false,
  },
  gemma: {
    ready: false,
    loadedModelId: "",
    selectedModelId: "gemma-4-E2B",
    cachedModels: [],
    hardware: null,
    downloading: false,
    progress: { loadedBytes: 0, totalBytes: 0, percent: 0 },
  },
  localServer: null,
  discoveredLocalServers: [],
  managedLlama: {
    running: false,
    pid: null,
    port: 8080,
    modelId: "",
    logs: [],
    status: "idle",
  },
  engine: {
    status: "offline",
    presetId: "",
    baseUrl: "",
    modelId: "",
    apiKey: "",
    rememberKey: false,
  },
  ai: {
    open: false,
    running: false,
    abortController: null,
    lastPrompt: "",
    pendingPrompt: "",
    dismissedLocalBanner: false,
    undoSnapshot: null,
    pendingForge: null,
    timeline: [],
  },
};

const listeners = new Map();
let saveIndicatorTimer = null;
let editorValueGetter = () => document.getElementById("code-editor")?.value ?? "";

export function registerEditorValueGetter(fn) {
  if (typeof fn === "function") editorValueGetter = fn;
}

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function getState() {
  return state;
}

export function setState(patch) {
  if (!patch || typeof patch !== "object") return state;
  Object.assign(state, patch);
  emit("state", state);
  return state;
}

export function subscribe(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event)?.delete(fn);
}

export function emit(event, payload) {
  const set = listeners.get(event);
  if (!set) return;
  for (const fn of set) {
    try {
      fn(payload);
    } catch (err) {
      console.error(`State listener error for "${event}":`, err);
    }
  }
}

export function setStatus(label, mode = "ready") {
  const pill = document.getElementById("status-pill");
  if (pill) {
    pill.textContent = label;
    pill.dataset.state = mode;
  }
  emit("status", { label, mode });
}

export function showToast(message, kind = "info") {
  emit("toast", { message: String(message || ""), kind });
}

function flashSaveIndicator() {
  const indicator = document.getElementById("save-indicator");
  if (!indicator) return;
  indicator.classList.add("is-visible");
  if (saveIndicatorTimer) clearTimeout(saveIndicatorTimer);
  saveIndicatorTimer = setTimeout(() => {
    indicator.classList.remove("is-visible");
  }, 1800);
}

const debouncedSaver = createDebouncedSaver((payload) => {
  const ok = saveWorkspaceStateNow(payload);
  if (ok) flashSaveIndicator();
}, 300);

export function scheduleSave() {
  if (!state.bundle) return;
  const entryFile = state.bundle.manifest?.entryFile || `main.${state.bundle.manifest?.fileExt || "txt"}`;
  const code = editorValueGetter();
  const nextFiles = { ...(state.bundle.files || {}), [entryFile]: code };
  state.bundle.files = nextFiles;
  debouncedSaver.schedule({
    bundle: state.bundle,
    trusted: state.bundleTrusted,
    code,
  });
}

export function cancelScheduledSave() {
  try {
    debouncedSaver.cancel?.();
  } catch {}
}

export function bindDialogBackdrop(dialog) {
  if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;
  const isOutside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener("pointerdown", (e) => {
    pressedOutside = isOutside(e);
  });
  dialog.addEventListener("pointerup", (e) => {
    if (pressedOutside && isOutside(e)) dialog.close();
  });
}

export function mountToastContainer(containerId = "toast-container") {
  const container = document.getElementById(containerId);
  if (!container) return;
  subscribe("toast", ({ message, kind }) => {
    const toast = el("div", "toast", message);
    toast.dataset.kind = kind || "info";
    toast.setAttribute("role", kind === "error" ? "alert" : "status");
    container.appendChild(toast);
    setTimeout(() => {
      toast.classList.add("is-leaving");
      setTimeout(() => toast.remove(), 180);
    }, 3200);
  });
}

export function bindResizeGutters(workspaceId = "workspace", leftId = "gutter-left", rightId = "gutter-right") {
  const ws = document.getElementById(workspaceId);
  const left = document.getElementById(leftId);
  const right = document.getElementById(rightId);
  if (!ws || !left || !right) return;
  const apply = () => {
    ws.style.setProperty("--left-w", `${state.leftPct}%`);
    ws.style.setProperty("--right-w", `${state.rightPct}%`);
  };
  const bind = (gutter, side) => {
    let dragging = false;
    gutter.addEventListener("pointerdown", (e) => {
      dragging = true;
      gutter.classList.add("dragging");
      gutter.setPointerCapture(e.pointerId);
    });
    gutter.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const r = ws.getBoundingClientRect();
      const pct = ((e.clientX - r.left) / r.width) * 100;
      if (side === "left") state.leftPct = Math.max(18, Math.min(48, pct));
      else state.rightPct = Math.max(18, Math.min(48, 100 - pct));
      apply();
    });
    const end = () => {
      dragging = false;
      gutter.classList.remove("dragging");
    };
    gutter.addEventListener("pointerup", end);
    gutter.addEventListener("pointercancel", end);
    gutter.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const d = e.key === "ArrowRight" ? 2 : -2;
      if (side === "left") state.leftPct = Math.max(18, Math.min(48, state.leftPct + d));
      else state.rightPct = Math.max(18, Math.min(48, state.rightPct - d));
      apply();
    });
  };
  bind(left, "left");
  bind(right, "right");
  apply();
}
