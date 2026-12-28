/**
 * langbuildX — Central Studio State, Pub/Sub & Undo Store
 */

import { PRESETS, cloneIR } from "./ir-schema.js";
import { saveWorkspaceStateNow, createDebouncedSaver } from "./storage.js";

export const STORAGE_HIDE_WELCOME = "langbuildx_hide_welcome";
export const STORAGE_WORKSPACE_MODE = "langbuildx_workspace_mode_v1";
export const STORAGE_THEME = "langbuildx_theme_v1";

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

export const RULE_META = {
  PRINT: {
    title: "Show a message",
    helperSlots: ["value", "expr", "message"],
    requiredGroups: [["expr", "value", "message"]],
  },
  SET_VAR: {
    title: "Remember a value",
    helperSlots: ["name", "value", "expr"],
    requiredGroups: [["name"], ["expr", "value"]],
  },
  IF: {
    title: "Check a condition",
    helperSlots: ["condition", "cond"],
    requiredGroups: [["cond", "condition"]],
  },
  ELSE: {
    title: "Otherwise do this",
    helperSlots: [],
    requiredGroups: [],
  },
  REPEAT_N: {
    title: "Repeat N times",
    helperSlots: ["times", "count"],
    requiredGroups: [["count", "times"]],
  },
  WHILE: {
    title: "Repeat while true",
    helperSlots: ["condition", "cond"],
    requiredGroups: [["cond", "condition"]],
  },
  CLEAR_CANVAS: {
    title: "Clear canvas",
    helperSlots: [],
    requiredGroups: [],
  },
  DRAW_CIRCLE: {
    title: "Draw a circle",
    helperSlots: ["x", "y", "r", "color"],
    requiredGroups: [["x"], ["y"], ["r", "size"], ["color"]],
  },
  DRAW_RECT: {
    title: "Draw a rectangle",
    helperSlots: ["x", "y", "w", "h", "color"],
    requiredGroups: [["x"], ["y"], ["w"], ["h"], ["color"]],
  },
  DRAW_LINE: {
    title: "Draw a line",
    helperSlots: ["x1", "y1", "x2", "y2", "color"],
    requiredGroups: [["x1"], ["y1"], ["x2"], ["y2"], ["color"]],
  },
  MACRO: {
    title: "Custom shortcut",
    helperSlots: ["value", "name"],
    requiredGroups: [],
  },
};

export const ACCORDION_GROUPS = [
  { id: "talk", label: "Talk (Output)", actions: ["PRINT"] },
  { id: "remember", label: "Remember (Variables)", actions: ["SET_VAR"] },
  { id: "decide", label: "Decide (If / Else)", actions: ["IF", "ELSE"] },
  { id: "repeat", label: "Repeat (Loops)", actions: ["REPEAT_N", "WHILE"] },
  { id: "draw", label: "Draw (Canvas)", actions: ["CLEAR_CANVAS", "DRAW_CIRCLE", "DRAW_RECT", "DRAW_LINE"] },
  { id: "shortcuts", label: "Custom Shortcuts", actions: ["MACRO"], isMacros: true },
  { id: "operators", label: "Words & Math (Operators)", isOperators: true },
];

export const OPERATOR_LABELS = {
  "+": "Plus",
  "-": "Minus",
  "*": "Times",
  "/": "Divide",
  "==": "Equals",
  "!=": "Not equal",
  ">": "Greater",
  "<": "Less",
  and: "And",
  or: "Or",
};

const state = {
  presetId: "english-like",
  activeIR: cloneIR(PRESETS["english-like"].ir),
  errorLine: null,
  activeLine: 1,
  hasRun: false,
  lastCompiled: null,
  lastAst: [],
  lastEnv: {},
  lastOutput: [],
  lastArtifacts: null,
  workspaceMode: "simple",
  theme: "soft-dark",
  breakpoints: new Set(),
  debugSession: null,
  leftPct: 30,
  rightPct: 30,
  openAccordions: new Set(["talk"]),
  macroFormOpen: false,
  hasTrustedJsMacros: false,
  untrustedJsMacros: [],
  brain: "builtin",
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
    pendingProposal: null,
    undoSnapshot: null,
    lastPrompt: "",
    dismissedLocalBanner: false,
  },
};

const listeners = new Map();
const undoStack = [];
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

export function pushUndoSnapshot(snap) {
  if (!snap) return;
  undoStack.push(snap);
  state.ai.undoSnapshot = snap;
  emit("undo", snap);
}

export function popUndoSnapshot() {
  const snap = undoStack.pop() || null;
  state.ai.undoSnapshot = undoStack[undoStack.length - 1] || null;
  emit("undo", state.ai.undoSnapshot);
  return snap;
}

export function clearUndo() {
  undoStack.length = 0;
  state.ai.undoSnapshot = null;
  emit("undo", null);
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
  debouncedSaver.schedule({
    presetId: state.presetId,
    activeIR: cloneIR(state.activeIR),
    code: editorValueGetter(),
  });
}

export function cancelScheduledSave() {
  try {
    debouncedSaver.cancel?.();
  } catch {
    // Ignore if debouncer has no cancel method
  }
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


