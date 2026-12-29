/**
 * langbuildX — Pro IDE Workbench Shell (Dynamic Bundle Host)
 * Zero-CDN VS Code-inspired dual-mode workspace:
 * Activity Bar, Explorer (VFS), Language Guide Summary, Cross-File Search,
 * Time-Travel Debugger, Test Explorer, Multi-Tab + Split Editor,
 * Dynamic Manifest Highlighter, IntelliSense, Find & Replace, Canvas Minimap,
 * Resizable Bottom Workbench (Problems, Output, Tokens & AST, Generated JS, REPL),
 * and Status Bar.
 */

import { validateManifest, validateTests } from "../lang-host.js";
import { runBundleAsync } from "../sandbox.js";
import {
  isProtectedFile,
  createVfsFromBundle,
  loadVfs,
  saveVfs,
  listFiles,
  getFile,
  upsertFile,
  createFile,
  renameFile,
  deleteFile,
  duplicateFile,
  searchProjectFiles,
  replaceInProjectFiles,
} from "../vfs.js";
import { highlightCodeHTML, getAutocompleteSuggestions, renderMinimap } from "./highlighter.js";
import { formatGeneratedJsWithLineMap, getEditorValue, setEditorValue, syncJsonAndTests } from "./editor-panel.js";
import { getState, el, emit, subscribe, scheduleSave, showToast, setStatus } from "../state.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function svgIcon(paths, size = 20) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = paths;
  return svg;
}

const ICONS = {
  explorer: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>',
  grammar: '<path d="M4 6h16M4 12h10M4 18h14"/><circle cx="19" cy="12" r="2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  debug: '<path d="M8 5.14v14l11-7-11-7z"/>',
  tests: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  ai: '<path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
};

let shell = null;
let vfs = null;
let openTabs = [];
let activeFile = "main.txt";
let activeSidebar = "explorer";
let sidebarCollapsed = false;
let bottomCollapsed = false;
let activeBottomTab = "problems";
let bottomHeight = 200;
let splitOpen = false;
let splitMode = "js"; // "js" | "manifest"
let minimapVisible = true;
let findBarOpen = false;
let findCase = false;
let findRegex = false;
let acItems = [];
let acIndex = 0;
let acOpen = false;
let replLog = [];
let problems = [];
let searchQuery = "";
let searchReplace = "";
let searchCase = false;
let searchRegex = false;
let testResults = {};
let hooks = {
  onRun: () => {},
  onSwitchMode: () => {},
  onOpenSettings: () => {},
  onOpenAi: () => {},
  onBundleSynced: () => {},
};
const dom = {};

function getEntryFileName() {
  const bundle = getState().bundle;
  if (!bundle?.manifest) return "main.txt";
  return bundle.manifest.entryFile || `main.${bundle.manifest.fileExt || "txt"}`;
}

function isProgramFile(name) {
  return name === getEntryFileName() || (!name.endsWith(".json") && !name.startsWith("lang/"));
}

function ensureVfs() {
  const state = getState();
  if (!vfs) {
    if (state.bundle) {
      vfs = createVfsFromBundle(state.bundle);
    } else {
      vfs = loadVfs() || { files: {} };
    }
    saveVfs(vfs);
  }
  state.vfs = vfs;
  return vfs;
}

function commitVfs(nextVfs) {
  vfs = nextVfs;
  getState().vfs = nextVfs;
  saveVfs(nextVfs);
  return nextVfs;
}

function getActiveContent() {
  const store = ensureVfs();
  const f = getFile(store, activeFile);
  return f ? f.content : "";
}

function setActiveContent(text) {
  const state = getState();
  let store = ensureVfs();
  store = upsertFile(store, activeFile, text);
  commitVfs(store);

  if (!state.bundle) return;

  if (activeFile === getEntryFileName()) {
    setEditorValue(text);
    state.bundle.files = { ...(state.bundle.files || {}), [activeFile]: text };
    scheduleSave();
  } else if (activeFile === "language.manifest.json") {
    try {
      const parsed = JSON.parse(text);
      const check = validateManifest(parsed);
      if (check.valid) {
        state.bundle.manifest = check.manifest;
        problems = [];
        syncJsonAndTests();
        emit("bundle-changed", state.bundle);
        hooks.onBundleSynced();
        scheduleSave();
      } else {
        problems = check.errors.map((e) => ({ line: 1, file: "language.manifest.json", message: e }));
      }
    } catch (err) {
      problems = [{ line: 1, file: "language.manifest.json", message: `Invalid JSON: ${err.message}` }];
    }
  } else if (activeFile === "lang/compiler.js") {
    state.bundle.compilerCode = text;
    problems = [];
    scheduleSave();
  } else if (activeFile === "lang/runtime.js") {
    state.bundle.runtimeCode = text;
    problems = [];
    scheduleSave();
  } else if (activeFile === "tests.json") {
    try {
      const parsed = JSON.parse(text);
      const check = validateTests(parsed);
      if (check.valid) {
        state.bundle.tests = check.tests;
        problems = [];
        syncJsonAndTests();
        scheduleSave();
      } else {
        problems = check.errors.map((e) => ({ line: 1, file: "tests.json", message: e }));
      }
    } catch (err) {
      problems = [{ line: 1, file: "tests.json", message: `Invalid tests.json: ${err.message}` }];
    }
  } else {
    state.bundle.files = { ...(state.bundle.files || {}), [activeFile]: text };
    scheduleSave();
  }
}

export function rebuildVfsFromBundle() {
  const state = getState();
  if (!state.bundle) {
    vfs = { files: {} };
    openTabs = [];
    activeFile = "";
    renderAll();
    return;
  }
  vfs = createVfsFromBundle(state.bundle);
  commitVfs(vfs);
  const entry = getEntryFileName();
  const available = listFiles(vfs).map((f) => (typeof f === "string" ? f : f?.name)).filter(Boolean);
  openTabs = [entry, "language.manifest.json", "lang/compiler.js", "lang/runtime.js"].filter((n) => available.includes(n));
  if (!openTabs.length && available.length) openTabs = [available[0]];
  activeFile = available.includes(entry) ? entry : openTabs[0] || "";
  if (dom.textarea) dom.textarea.value = getActiveContent();
  problems = [];
  testResults = {};
  renderAll();
}

export function openFileInProIde(fileName) {
  const store = ensureVfs();
  const f = getFile(store, fileName);
  if (!f) {
    showToast(`File "${fileName}" not found in bundle.`, "warn");
    return;
  }
  if (!openTabs.includes(fileName)) openTabs.push(fileName);
  activeFile = fileName;
  if (dom.textarea) dom.textarea.value = f.content;
  renderTabs();
  renderSidebar();
  renderEditorHighlightAndGutter();
  renderSplitPane();
  updateStatusBar();
}

export function syncProIde({ fromSimpleCode = false } = {}) {
  if (!shell) return;
  const state = getState();
  if (!state.bundle) return;
  const entry = getEntryFileName();
  if (!vfs) {
    rebuildVfsFromBundle();
    return;
  }
  if (fromSimpleCode) {
    let store = upsertFile(vfs, entry, getEditorValue());
    store = upsertFile(store, "language.manifest.json", JSON.stringify(state.bundle.manifest || {}, null, 2));
    store = upsertFile(store, "lang/compiler.js", state.bundle.compilerCode || "");
    store = upsertFile(store, "lang/runtime.js", state.bundle.runtimeCode || "");
    store = upsertFile(store, "tests.json", JSON.stringify(state.bundle.tests || [], null, 2));
    commitVfs(store);
  }
  if (dom.textarea && activeFile === entry) {
    const simpleVal = getEditorValue();
    if (dom.textarea.value !== simpleVal) dom.textarea.value = simpleVal;
  }
  renderAll();
}

// ---------------------------------------------------------------------------
// Editor Highlight, Gutter, Minimap & Autocomplete
// ---------------------------------------------------------------------------

function getCursorPos() {
  const ta = dom.textarea;
  if (!ta) return { line: 1, col: 1 };
  const before = ta.value.slice(0, ta.selectionStart || 0);
  const lines = before.split("\n");
  return { line: lines.length, col: lines[lines.length - 1].length + 1 };
}

function renderMinimapCanvas() {
  if (!dom.minimapCanvas || !minimapVisible) return;
  const state = getState();
  const { line } = getCursorPos();
  renderMinimap(dom.minimapCanvas, dom.textarea?.value || "", state.bundle?.manifest, {
    activeLine: line,
    errorLine: state.errorLine,
    breakpoints: state.breakpoints,
  });
}

function renderEditorHighlightAndGutter() {
  if (!dom.textarea || !dom.highlightPre || !dom.gutter) return;
  const state = getState();
  const code = dom.textarea.value;
  const manifest = state.bundle?.manifest || null;

  if (isProgramFile(activeFile)) {
    dom.highlightPre.innerHTML = highlightCodeHTML(code, manifest, { errorLine: state.errorLine });
  } else {
    const escaped = code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    dom.highlightPre.textContent = "";
    const preSpan = el("span", "hl-line", "");
    preSpan.innerHTML = escaped;
    dom.highlightPre.appendChild(preSpan);
  }

  const lineCount = Math.max(1, code.split("\n").length);
  const pausedLine = state.debugSession?.pausedLine || null;
  const frag = document.createDocumentFragment();
  for (let i = 1; i <= lineCount; i++) {
    const isBp = state.breakpoints.has(i);
    const isPaused = pausedLine === i;
    const isErr = state.errorLine === i;
    const row = el("button", `pro-gutter-line${isBp ? " has-bp" : ""}${isPaused ? " is-paused" : ""}${isErr ? " is-error" : ""}`);
    row.type = "button";
    row.dataset.line = String(i);
    row.title = isBp ? `Remove breakpoint at line ${i}` : `Add breakpoint at line ${i}`;
    row.appendChild(el("span", "pro-bp-dot"));
    row.appendChild(el("span", "pro-ln-num", String(i)));
    row.addEventListener("click", () => toggleBreakpoint(i));
    frag.appendChild(row);
  }
  dom.gutter.textContent = "";
  dom.gutter.appendChild(frag);
  syncScroll();
  renderMinimapCanvas();
}

function syncScroll() {
  if (!dom.textarea || !dom.highlightPre || !dom.gutter) return;
  dom.highlightPre.scrollTop = dom.textarea.scrollTop;
  dom.highlightPre.scrollLeft = dom.textarea.scrollLeft;
  dom.gutter.scrollTop = dom.textarea.scrollTop;
}

function hideAutocomplete() {
  acOpen = false;
  if (dom.acMenu) dom.acMenu.hidden = true;
}

function showAutocomplete(force = false) {
  if (!dom.textarea || !dom.acMenu || !isProgramFile(activeFile)) return hideAutocomplete();
  const pos = dom.textarea.selectionStart || 0;
  const items = getAutocompleteSuggestions(dom.textarea.value, pos, getState().bundle?.manifest);
  if (!items.length && !force) return hideAutocomplete();
  acItems = items;
  acIndex = 0;
  acOpen = items.length > 0;
  if (!acOpen) return hideAutocomplete();

  dom.acMenu.textContent = "";
  items.forEach((item, idx) => {
    const row = el("button", `pro-ac-item${idx === 0 ? " is-selected" : ""}`);
    row.type = "button";
    row.append(
      el("span", `pro-ac-kind kind-${item.kind}`, item.kind),
      el("span", "pro-ac-label", item.label),
      el("span", "pro-ac-detail", item.detail || "")
    );
    row.addEventListener("mousedown", (e) => {
      e.preventDefault();
      acceptAutocomplete(idx);
    });
    dom.acMenu.appendChild(row);
  });
  dom.acMenu.hidden = false;
}

function acceptAutocomplete(idx = acIndex) {
  const item = acItems[idx];
  if (!item || !dom.textarea) return hideAutocomplete();
  const ta = dom.textarea;
  const pos = ta.selectionStart || 0;
  const before = ta.value.slice(0, pos);
  const after = ta.value.slice(ta.selectionEnd || pos);
  const m = /[\p{L}\p{N}_]+$/u.exec(before);
  const start = m ? pos - m[0].length : pos;
  const text = item.insertText || item.label;
  ta.value = ta.value.slice(0, start) + text + after;
  ta.selectionStart = ta.selectionEnd = start + text.length;
  setActiveContent(ta.value);
  hideAutocomplete();
  renderEditorHighlightAndGutter();
  updateStatusBar();
}

// ---------------------------------------------------------------------------
// Breakpoints & Time-Travel Debugger (Isolated Web Worker)
// ---------------------------------------------------------------------------

function toggleBreakpoint(line) {
  const state = getState();
  if (state.breakpoints.has(line)) state.breakpoints.delete(line);
  else state.breakpoints.add(line);
  renderEditorHighlightAndGutter();
  if (activeSidebar === "debug") renderSidebar();
}

export async function startDebugSession() {
  const state = getState();
  if (!state.bundle) return showToast("Open a .lbx bundle or create an Empty Skeleton first.", "warn");
  if (!state.bundleTrusted) return showToast("Trust this .lbx bundle before debugging.", "warn");

  const src = getEditorValue();
  const res = await runBundleAsync({
    compilerCode: state.bundle.compilerCode || "",
    runtimeCode: state.bundle.runtimeCode || "",
    source: src,
    debug: true,
  });

  state.lastCompiled = {
    ok: res.ok,
    code: res.code || "",
    tokens: res.tokens || [],
    ast: res.ast || [],
    lineMap: res.lineMap || {},
    error: res.error || null,
  };
  state.lastOutput = Array.isArray(res.output) ? res.output : [];
  state.lastEnv = res.finalEnv || {};

  const trace = Array.isArray(res.trace) ? res.trace : [];
  if (!res.ok) {
    state.errorLine = res.error?.line || null;
    problems = [{ line: res.error?.line || 1, file: getEntryFileName(), message: res.error?.message || "Debug run failed." }];
    activeBottomTab = "problems";
    renderBottomPanel();
    renderEditorHighlightAndGutter();
    return setStatus("Debug error", "error");
  }

  let idx = 0;
  if (state.breakpoints.size > 0 && trace.length > 0) {
    const bpIdx = trace.findIndex((f) => state.breakpoints.has(f.line));
    if (bpIdx >= 0) idx = bpIdx;
  }

  state.debugSession = {
    trace,
    index: idx,
    pausedLine: trace[idx]?.line || null,
    env: trace[idx]?.env || trace[idx]?.envSnapshot || res.finalEnv || {},
    ok: true,
  };
  activeSidebar = "debug";
  sidebarCollapsed = false;
  if (dom.sidebar) dom.sidebar.hidden = false;
  setStatus(trace.length ? `Paused L${state.debugSession.pausedLine}` : "Finished (0 trace frames)", "ok");
  renderSidebar();
  renderEditorHighlightAndGutter();
  renderBottomPanel();
}

export function debugStepForward() {
  const s = getState().debugSession;
  if (!s || !s.trace.length) return;
  if (s.index < s.trace.length - 1) s.index += 1;
  s.pausedLine = s.trace[s.index].line;
  s.env = s.trace[s.index].env || s.trace[s.index].envSnapshot || {};
  renderSidebar();
  renderEditorHighlightAndGutter();
}

export function debugStepBack() {
  const s = getState().debugSession;
  if (!s || !s.trace.length) return;
  if (s.index > 0) s.index -= 1;
  s.pausedLine = s.trace[s.index].line;
  s.env = s.trace[s.index].env || s.trace[s.index].envSnapshot || {};
  renderSidebar();
  renderEditorHighlightAndGutter();
}

export function debugContinue() {
  const state = getState();
  const s = state.debugSession;
  if (!s || !s.trace.length) return;
  for (let i = s.index + 1; i < s.trace.length; i++) {
    if (state.breakpoints.has(s.trace[i].line)) {
      s.index = i;
      s.pausedLine = s.trace[i].line;
      s.env = s.trace[i].env || s.trace[i].envSnapshot || {};
      renderSidebar();
      renderEditorHighlightAndGutter();
      return;
    }
  }
  s.index = s.trace.length - 1;
  s.pausedLine = s.trace[s.index].line;
  s.env = s.trace[s.index].env || s.trace[s.index].envSnapshot || {};
  renderSidebar();
  renderEditorHighlightAndGutter();
}

export function debugStop() {
  getState().debugSession = null;
  renderSidebar();
  renderEditorHighlightAndGutter();
  setStatus("Ready", "ready");
}

// ---------------------------------------------------------------------------
// Toggles & File Ops
// ---------------------------------------------------------------------------

export function toggleSplitEditor() {
  splitOpen = !splitOpen;
  if (dom.splitPane) dom.splitPane.hidden = !splitOpen;
  if (splitOpen) renderSplitPane();
}

export function toggleMinimap() {
  minimapVisible = !minimapVisible;
  if (dom.minimapCanvas) dom.minimapCanvas.hidden = !minimapVisible;
  if (minimapVisible) renderMinimapCanvas();
}

export function toggleBottomPanel() {
  bottomCollapsed = !bottomCollapsed;
  if (dom.bottomPanel) dom.bottomPanel.hidden = bottomCollapsed;
}

export function toggleFindBar(showReplace = false) {
  findBarOpen = !findBarOpen || (showReplace && dom.findReplaceRow?.hidden);
  if (dom.findBar) dom.findBar.hidden = !findBarOpen;
  if (dom.findReplaceRow) dom.findReplaceRow.hidden = !showReplace;
  if (findBarOpen) dom.findInput?.focus();
}

export function createNewVfsFile() {
  const name = window.prompt("New file name:", `helper.${getState().bundle?.manifest?.fileExt || "txt"}`);
  if (!name || !name.trim()) return;
  const clean = name.trim();
  const res = createFile(ensureVfs(), clean, "");
  if (!res.ok) return showToast(res.error || "Could not create file.", "error");
  commitVfs(res.vfs);
  openFileInProIde(clean);
}

// ---------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------

function renderTabs() {
  if (!dom.tabBar) return;
  dom.tabBar.textContent = "";
  for (const name of openTabs) {
    const tab = el("div", `pro-tab${name === activeFile ? " is-active" : ""}`);
    const label = el("button", "pro-tab-label", name);
    label.type = "button";
    label.addEventListener("click", () => openFileInProIde(name));
    tab.appendChild(label);
    if (openTabs.length > 1) {
      const close = el("button", "pro-tab-close", "×");
      close.type = "button";
      close.setAttribute("aria-label", `Close ${name}`);
      close.addEventListener("click", (e) => {
        e.stopPropagation();
        openTabs = openTabs.filter((t) => t !== name);
        if (activeFile === name) activeFile = openTabs[0] || "";
        if (dom.textarea) dom.textarea.value = getActiveContent();
        renderTabs();
        renderEditorHighlightAndGutter();
        renderSplitPane();
      });
      tab.appendChild(close);
    }
    dom.tabBar.appendChild(tab);
  }
}

function renderSplitPane() {
  if (!dom.splitPane || !splitOpen || !dom.splitPre) return;
  const state = getState();
  if (splitMode === "manifest") {
    dom.splitPre.textContent = state.bundle?.manifest
      ? JSON.stringify(state.bundle.manifest, null, 2)
      : "// No manifest loaded";
  } else {
    const c = state.lastCompiled;
    dom.splitPre.textContent = c?.code
      ? formatGeneratedJsWithLineMap(c.code, c.lineMap || {})
      : "// Press Run or Debug to inspect generated JS";
  }
}

function renderSidebar() {
  if (!dom.sidebar) return;
  dom.sidebar.textContent = "";
  const state = getState();

  for (const btn of dom.activityBtns || []) {
    btn.setAttribute("aria-pressed", String(btn.dataset.sidebar === activeSidebar && !sidebarCollapsed));
  }

  const head = el("div", "pro-sidebar-head");
  const titleMap = { explorer: "EXPLORER", grammar: "LANGUAGE GUIDE", search: "SEARCH", debug: "RUN & DEBUG", tests: "TEST EXPLORER" };
  head.appendChild(el("span", "pro-sidebar-title", titleMap[activeSidebar] || activeSidebar.toUpperCase()));
  if (activeSidebar === "explorer") {
    const addBtn = el("button", "pro-sidebar-action", "+ File");
    addBtn.type = "button";
    addBtn.addEventListener("click", createNewVfsFile);
    head.appendChild(addBtn);
  }
  dom.sidebar.appendChild(head);

  const body = el("div", "pro-sidebar-body");

  if (activeSidebar === "explorer") {
    const files = listFiles(ensureVfs());
    if (!files.length) {
      body.appendChild(el("p", "pro-sidebar-empty", "No files loaded. Create an Empty Skeleton or open a .lbx pack."));
    }
    for (const f of files) {
      const fileName = typeof f === "string" ? f : f?.name;
      if (!fileName) continue;
      const row = el("div", `pro-file-row${fileName === activeFile ? " is-active" : ""}`);
      const btn = el("button", "pro-file-btn", fileName);
      btn.type = "button";
      btn.addEventListener("click", () => openFileInProIde(fileName));
      row.appendChild(btn);

      if (!isProtectedFile(fileName)) {
        const actions = el("span", "pro-file-actions");
        const dup = el("button", "pro-mini-btn", "Dup");
        dup.type = "button";
        dup.addEventListener("click", () => {
          const r = duplicateFile(ensureVfs(), fileName);
          if (r.ok) { commitVfs(r.vfs); renderSidebar(); }
        });
        const ren = el("button", "pro-mini-btn", "Ren");
        ren.type = "button";
        ren.addEventListener("click", () => {
          const next = window.prompt("Rename file:", fileName);
          if (!next || next === fileName) return;
          const r = renameFile(ensureVfs(), fileName, next.trim());
          if (r.ok) {
            commitVfs(r.vfs);
            openTabs = openTabs.map((t) => (t === fileName ? next.trim() : t));
            if (activeFile === fileName) activeFile = next.trim();
            renderTabs();
            renderSidebar();
          } else {
            showToast(r.error || "Rename failed.", "error");
          }
        });
        const del = el("button", "pro-mini-btn is-danger", "×");
        del.type = "button";
        del.addEventListener("click", () => {
          const r = deleteFile(ensureVfs(), fileName);
          if (r.ok) {
            commitVfs(r.vfs);
            openTabs = openTabs.filter((t) => t !== fileName);
            if (activeFile === fileName) activeFile = openTabs[0] || "";
            if (dom.textarea) dom.textarea.value = getActiveContent();
            renderTabs();
            renderSidebar();
            renderEditorHighlightAndGutter();
          }
        });
        actions.append(dup, ren, del);
        row.appendChild(actions);
      }
      body.appendChild(row);
    }
  } else if (activeSidebar === "grammar") {
    const m = state.bundle?.manifest;
    if (!m) {
      body.appendChild(el("p", "pro-sidebar-empty", "No language manifest loaded."));
    } else {
      body.appendChild(el("div", "pro-summary-item", `${m.name} (${m.domain || "custom"})`));
      const syn = m.syntax || {};
      if (syn.keywords?.length) body.appendChild(el("div", "pro-summary-sub", `Keywords: ${syn.keywords.join(", ")}`));
      if (syn.types?.length) body.appendChild(el("div", "pro-summary-sub", `Types: ${syn.types.join(", ")}`));
      if (syn.builtins?.length) body.appendChild(el("div", "pro-summary-sub", `Built-ins: ${syn.builtins.join(", ")}`));
      const editManifest = el("button", "secondary-btn", "Edit language.manifest.json");
      editManifest.type = "button";
      editManifest.addEventListener("click", () => openFileInProIde("language.manifest.json"));
      body.appendChild(editManifest);
    }
  } else if (activeSidebar === "search") {
    const qInp = el("input", "pro-sidebar-input");
    qInp.type = "text";
    qInp.placeholder = "Search across files…";
    qInp.value = searchQuery;
    const rInp = el("input", "pro-sidebar-input");
    rInp.type = "text";
    rInp.placeholder = "Replace with…";
    rInp.value = searchReplace;
    const runBtn = el("button", "secondary-btn", "Search");
    runBtn.type = "button";
    const repBtn = el("button", "secondary-btn", "Replace All");
    repBtn.type = "button";
    const resultsDiv = el("div", "pro-search-results");

    const doSearch = () => {
      searchQuery = qInp.value;
      resultsDiv.textContent = "";
      if (!searchQuery) return;
      const matches = searchProjectFiles(ensureVfs(), searchQuery, { caseSensitive: searchCase, regex: searchRegex });
      resultsDiv.appendChild(el("div", "pro-summary-sub", `${matches.length} match${matches.length === 1 ? "" : "es"}`));
      for (const m of matches.slice(0, 60)) {
        const item = el("button", "pro-search-hit", `${m.file}:${m.line} — ${m.text.trim()}`);
        item.type = "button";
        item.addEventListener("click", () => openFileInProIde(m.file));
        resultsDiv.appendChild(item);
      }
    };
    runBtn.addEventListener("click", doSearch);
    repBtn.addEventListener("click", () => {
      searchQuery = qInp.value;
      searchReplace = rInp.value;
      const res = replaceInProjectFiles(ensureVfs(), searchQuery, searchReplace, { caseSensitive: searchCase, regex: searchRegex });
      if (res?.vfs) {
        commitVfs(res.vfs);
        if (dom.textarea) dom.textarea.value = getActiveContent();
        renderEditorHighlightAndGutter();
        doSearch();
      }
    });
    const row = el("div", "pro-btn-row");
    row.append(runBtn, repBtn);
    body.append(qInp, rInp, row, resultsDiv);
  } else if (activeSidebar === "debug") {
    const dbg = state.debugSession;
    const btnRow = el("div", "pro-btn-row");
    const startBtn = el("button", "engine-btn-primary", "Debug");
    startBtn.type = "button";
    startBtn.addEventListener("click", startDebugSession);
    const contBtn = el("button", "secondary-btn", "Cont");
    contBtn.type = "button";
    contBtn.disabled = !dbg;
    contBtn.addEventListener("click", debugContinue);
    const backBtn = el("button", "secondary-btn", "Back");
    backBtn.type = "button";
    backBtn.disabled = !dbg;
    backBtn.addEventListener("click", debugStepBack);
    const stepBtn = el("button", "secondary-btn", "Step");
    stepBtn.type = "button";
    stepBtn.disabled = !dbg;
    stepBtn.addEventListener("click", debugStepForward);
    const stopBtn = el("button", "secondary-btn", "Stop");
    stopBtn.type = "button";
    stopBtn.disabled = !dbg;
    stopBtn.addEventListener("click", debugStop);
    btnRow.append(startBtn, contBtn, backBtn, stepBtn, stopBtn);
    body.appendChild(btnRow);

    if (dbg) {
      body.appendChild(el("div", "pro-summary-sub", `Step ${dbg.trace.length ? dbg.index + 1 : 0} / ${dbg.trace.length} (Line ${dbg.pausedLine || "-"})`));
      const watchTitle = el("div", "pro-sidebar-subhead", "WATCH (env)");
      body.appendChild(watchTitle);
      const entries = Object.entries(dbg.env || {});
      if (!entries.length) body.appendChild(el("div", "pro-summary-sub", "(no variables)"));
      for (const [k, v] of entries) {
        body.appendChild(el("div", "pro-watch-row", `${k} = ${JSON.stringify(v)}`));
      }
    }
    const bpTitle = el("div", "pro-sidebar-subhead", `BREAKPOINTS (${state.breakpoints.size})`);
    body.appendChild(bpTitle);
    for (const bp of Array.from(state.breakpoints).sort((a, b) => a - b)) {
      const r = el("div", "pro-watch-row", `Line ${bp}`);
      body.appendChild(r);
    }
  } else if (activeSidebar === "tests") {
    const tests = Array.isArray(state.bundle?.tests) ? state.bundle.tests : [];
    const runAllBtn = el("button", "engine-btn-primary", "Run All Tests");
    runAllBtn.type = "button";
    runAllBtn.addEventListener("click", async () => {
      for (let i = 0; i < tests.length; i++) await runSingleTest(i);
    });
    const addBtn = el("button", "secondary-btn", "+ Add Test");
    addBtn.type = "button";
    addBtn.addEventListener("click", () => {
      if (!state.bundle) return;
      const name = window.prompt("Test name:", `Test ${tests.length + 1}`);
      if (!name) return;
      state.bundle.tests = [...tests, { name: name.trim(), code: getEditorValue(), expectOutput: [...(state.lastOutput || [])] }];
      let store = upsertFile(ensureVfs(), "tests.json", JSON.stringify(state.bundle.tests, null, 2));
      commitVfs(store);
      syncJsonAndTests();
      scheduleSave();
      renderSidebar();
    });
    const row = el("div", "pro-btn-row");
    row.append(runAllBtn, addBtn);
    body.appendChild(row);
    tests.forEach((t, idx) => {
      const item = el("div", "pro-test-item");
      const top = el("div", "pro-test-head");
      top.appendChild(el("span", null, t.name || `Test ${idx + 1}`));
      const play = el("button", "pro-mini-btn", "▶");
      play.type = "button";
      play.addEventListener("click", () => runSingleTest(idx));
      top.appendChild(play);
      item.appendChild(top);
      const r = testResults[idx];
      if (r) item.appendChild(el("div", `pro-test-status ${r.ok ? "pass" : "fail"}`, r.ok ? "PASS" : r.detail));
      body.appendChild(item);
    });
  }

  dom.sidebar.appendChild(body);
}

async function runSingleTest(idx) {
  const state = getState();
  const t = (state.bundle?.tests || [])[idx];
  if (!t || !state.bundle) return;
  const res = await runBundleAsync({
    compilerCode: state.bundle.compilerCode || "",
    runtimeCode: state.bundle.runtimeCode || "",
    source: String(t.code ?? ""),
  });
  let ok = Boolean(res.ok);
  let detail = res.ok ? "" : (res.error?.message || "Error");
  if (ok && Array.isArray(t.expectOutput)) {
    const exp = t.expectOutput.map(String);
    const got = (res.output || []).map(String);
    ok = exp.length === got.length && exp.every((v, i) => v === got[i]);
    if (!ok) detail = `Expected ${JSON.stringify(exp)}, got ${JSON.stringify(got)}`;
  }
  testResults[idx] = { ok, detail };
  renderSidebar();
}

function renderBottomPanel() {
  if (!dom.bottomPanel || !dom.bottomBody) return;
  dom.bottomPanel.hidden = bottomCollapsed;
  for (const btn of dom.bottomTabs || []) {
    btn.setAttribute("aria-selected", String(btn.dataset.bottomTab === activeBottomTab));
  }
  dom.bottomBody.textContent = "";
  const state = getState();

  if (activeBottomTab === "problems") {
    if (!problems.length) {
      dom.bottomBody.appendChild(el("div", "pro-empty-msg", "No problems detected."));
    } else {
      for (const p of problems) {
        dom.bottomBody.appendChild(el("div", "pro-problem-row", `${p.file}:${p.line} — ${p.message}`));
      }
    }
  } else if (activeBottomTab === "output") {
    const out = state.lastOutput || [];
    if (!out.length) {
      dom.bottomBody.appendChild(el("div", "pro-empty-msg", "Press Run to see console output."));
    } else {
      for (const line of out) dom.bottomBody.appendChild(el("div", "pro-output-line", String(line)));
    }
  } else if (activeBottomTab === "ast") {
    const c = state.lastCompiled;
    const pre = el("pre", "pro-code-dump");
    pre.textContent = JSON.stringify({ tokens: c?.tokens || [], ast: c?.ast || [] }, null, 2);
    dom.bottomBody.appendChild(pre);
  } else if (activeBottomTab === "js") {
    const c = state.lastCompiled;
    const pre = el("pre", "pro-code-dump");
    pre.textContent = c?.code
      ? formatGeneratedJsWithLineMap(c.code, c.lineMap || {})
      : "// Press Run or Debug to inspect generated JS";
    dom.bottomBody.appendChild(pre);
  } else if (activeBottomTab === "repl") {
    const logDiv = el("div", "pro-repl-log");
    for (const entry of replLog) {
      logDiv.appendChild(el("div", `pro-repl-line kind-${entry.kind}`, entry.text));
    }
    const form = el("form", "pro-repl-form");
    const inp = el("input", "pro-repl-input");
    inp.type = "text";
    inp.placeholder = "Evaluate snippet in active language bundle…";
    form.appendChild(inp);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const line = inp.value.trim();
      if (!line) return;
      inp.value = "";
      if (!state.bundle) return showToast("No language bundle loaded.", "warn");
      if (!state.bundleTrusted) return showToast("Trust this .lbx bundle first.", "warn");
      replLog.push({ kind: "in", text: `> ${line}` });
      const res = await runBundleAsync({
        compilerCode: state.bundle.compilerCode || "",
        runtimeCode: state.bundle.runtimeCode || "",
        source: line,
        initialEnv: state.lastEnv || {},
      });
      if (res.ok) {
        for (const o of res.output || []) replLog.push({ kind: "out", text: String(o) });
        if (!res.output?.length) replLog.push({ kind: "out", text: "(ok)" });
      } else {
        replLog.push({ kind: "err", text: res.error?.message || "Error" });
      }
      renderBottomPanel();
    });
    dom.bottomBody.append(logDiv, form);
  }
}

function updateStatusBar() {
  const state = getState();
  const { line, col } = getCursorPos();
  if (dom.langStatus) {
    dom.langStatus.textContent = state.bundle?.manifest?.name || "No Bundle";
  }
  if (dom.problemsStatus) {
    dom.problemsStatus.textContent = `${problems.length} Problems`;
  }
  if (dom.cursorStatus) {
    dom.cursorStatus.textContent = `Ln ${line}, Col ${col}`;
  }
}

function renderAll() {
  renderTabs();
  renderSidebar();
  renderEditorHighlightAndGutter();
  renderSplitPane();
  renderBottomPanel();
  updateStatusBar();
}

// ---------------------------------------------------------------------------
// Mount Shell
// ---------------------------------------------------------------------------

export function initProIde(options = {}) {
  hooks = { ...hooks, ...options };
  shell = document.getElementById("pro-ide-shell");
  if (!shell) return;
  shell.textContent = "";

  // Activity bar
  const activity = el("nav", "pro-activity-bar");
  activity.setAttribute("aria-label", "Pro IDE views");
  const navDefs = [
    ["explorer", "Explorer"],
    ["grammar", "Language Guide"],
    ["search", "Search"],
    ["debug", "Run & Debug"],
    ["tests", "Tests"],
  ];
  dom.activityBtns = [];
  for (const [id, title] of navDefs) {
    const b = el("button", "pro-activity-btn");
    b.type = "button";
    b.dataset.sidebar = id;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.appendChild(svgIcon(ICONS[id]));
    b.addEventListener("click", () => {
      if (activeSidebar === id && !sidebarCollapsed) {
        sidebarCollapsed = true;
      } else {
        activeSidebar = id;
        sidebarCollapsed = false;
      }
      if (dom.sidebar) dom.sidebar.hidden = sidebarCollapsed;
      renderSidebar();
    });
    dom.activityBtns.push(b);
    activity.appendChild(b);
  }
  const spacer = el("div", "pro-activity-spacer");
  const aiBtn = el("button", "pro-activity-btn");
  aiBtn.type = "button";
  aiBtn.title = "Forge Agent";
  aiBtn.appendChild(svgIcon(ICONS.ai));
  aiBtn.addEventListener("click", () => hooks.onOpenAi());
  const setBtn = el("button", "pro-activity-btn");
  setBtn.type = "button";
  setBtn.title = "Engine & Theme Settings";
  setBtn.appendChild(svgIcon(ICONS.settings));
  setBtn.addEventListener("click", () => hooks.onOpenSettings());
  activity.append(spacer, aiBtn, setBtn);

  // Sidebar
  dom.sidebar = el("aside", "pro-sidebar");

  // Center main area
  const center = el("div", "pro-center");
  dom.tabBar = el("div", "pro-tab-bar");

  // Find bar
  dom.findBar = el("div", "pro-find-bar");
  dom.findBar.hidden = true;
  dom.findInput = el("input", "pro-find-input");
  dom.findInput.type = "text";
  dom.findInput.placeholder = "Find in file…";
  dom.findReplaceRow = el("div", "pro-find-row");
  dom.findReplaceRow.hidden = true;
  const repInp = el("input", "pro-find-input");
  repInp.type = "text";
  repInp.placeholder = "Replace…";
  dom.findReplaceRow.appendChild(repInp);
  dom.findBar.append(dom.findInput, dom.findReplaceRow);

  // Editor row
  const editorRow = el("div", "pro-editor-row");
  dom.gutter = el("div", "pro-gutter");
  const stack = el("div", "pro-editor-stack");
  dom.highlightPre = el("pre", "pro-highlight-layer");
  dom.highlightPre.setAttribute("aria-hidden", "true");
  dom.textarea = el("textarea", "pro-code-textarea");
  dom.textarea.spellcheck = false;
  dom.acMenu = el("div", "pro-ac-menu");
  dom.acMenu.hidden = true;
  stack.append(dom.highlightPre, dom.textarea, dom.acMenu);
  dom.minimapCanvas = el("canvas", "pro-minimap-canvas");
  dom.minimapCanvas.width = 88;
  dom.minimapCanvas.height = 360;

  dom.splitPane = el("div", "pro-split-pane");
  dom.splitPane.hidden = true;
  const splitHead = el("div", "pro-split-head");
  const splitJsBtn = el("button", "pro-mini-btn", "JS");
  splitJsBtn.type = "button";
  splitJsBtn.addEventListener("click", () => { splitMode = "js"; renderSplitPane(); });
  const splitManifestBtn = el("button", "pro-mini-btn", "Manifest");
  splitManifestBtn.type = "button";
  splitManifestBtn.addEventListener("click", () => { splitMode = "manifest"; renderSplitPane(); });
  splitHead.append(splitJsBtn, splitManifestBtn);
  dom.splitPre = el("pre", "pro-code-dump");
  dom.splitPane.append(splitHead, dom.splitPre);

  editorRow.append(dom.gutter, stack, dom.minimapCanvas, dom.splitPane);

  // Bottom Workbench
  dom.bottomPanel = el("div", "pro-bottom-panel");
  dom.bottomPanel.style.height = `${bottomHeight}px`;
  const bottomHead = el("div", "pro-bottom-tabs");
  const tabDefs = [
    ["problems", "Problems"],
    ["output", "Output"],
    ["ast", "Tokens & AST"],
    ["js", "Generated JS"],
    ["repl", "REPL"],
  ];
  dom.bottomTabs = [];
  for (const [id, label] of tabDefs) {
    const b = el("button", "pro-bottom-tab", label);
    b.type = "button";
    b.dataset.bottomTab = id;
    b.addEventListener("click", () => {
      activeBottomTab = id;
      renderBottomPanel();
    });
    dom.bottomTabs.push(b);
    bottomHead.appendChild(b);
  }
  dom.bottomBody = el("div", "pro-bottom-body");
  dom.bottomPanel.append(bottomHead, dom.bottomBody);

  center.append(dom.tabBar, dom.findBar, editorRow, dom.bottomPanel);

  // Main layout row
  const mainRow = el("div", "pro-main-row");
  mainRow.append(activity, dom.sidebar, center);

  // Status bar
  const statusBar = el("footer", "pro-status-bar");
  const leftStatus = el("div", "pro-status-group");
  dom.langStatus = el("span", "pro-status-item", "No Bundle");
  dom.problemsStatus = el("button", "pro-status-item", "0 Problems");
  dom.problemsStatus.type = "button";
  dom.problemsStatus.addEventListener("click", () => {
    bottomCollapsed = false;
    activeBottomTab = "problems";
    renderBottomPanel();
  });
  leftStatus.append(dom.langStatus, dom.problemsStatus);

  const rightStatus = el("div", "pro-status-group");
  dom.cursorStatus = el("span", "pro-status-item", "Ln 1, Col 1");
  const mmToggle = el("button", "pro-status-item", "Minimap");
  mmToggle.type = "button";
  mmToggle.addEventListener("click", toggleMinimap);
  const modeToggle = el("button", "pro-status-item", "Simple Mode");
  modeToggle.type = "button";
  modeToggle.addEventListener("click", () => hooks.onSwitchMode("simple"));
  rightStatus.append(dom.cursorStatus, el("span", "pro-status-item", "UTF-8"), mmToggle, modeToggle);
  statusBar.append(leftStatus, rightStatus);

  shell.append(mainRow, statusBar);

  // Editor events
  dom.textarea.addEventListener("input", () => {
    setActiveContent(dom.textarea.value);
    renderEditorHighlightAndGutter();
    renderSplitPane();
    updateStatusBar();
    showAutocomplete(false);
  });
  dom.textarea.addEventListener("scroll", syncScroll);
  dom.textarea.addEventListener("click", () => { updateStatusBar(); hideAutocomplete(); });
  dom.textarea.addEventListener("keydown", (e) => {
    if (acOpen) {
      if (e.key === "ArrowDown") { e.preventDefault(); acIndex = (acIndex + 1) % acItems.length; return; }
      if (e.key === "ArrowUp") { e.preventDefault(); acIndex = (acIndex - 1 + acItems.length) % acItems.length; return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); return acceptAutocomplete(acIndex); }
      if (e.key === "Escape") { e.preventDefault(); return hideAutocomplete(); }
    }
    if ((e.ctrlKey || e.metaKey) && e.code === "Space") {
      e.preventDefault();
      showAutocomplete(true);
    } else if (e.key === "Tab") {
      e.preventDefault();
      const s = dom.textarea.selectionStart;
      const end = dom.textarea.selectionEnd;
      dom.textarea.value = dom.textarea.value.slice(0, s) + "  " + dom.textarea.value.slice(end);
      dom.textarea.selectionStart = dom.textarea.selectionEnd = s + 2;
      setActiveContent(dom.textarea.value);
      renderEditorHighlightAndGutter();
    } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      hooks.onRun();
    }
  });

  subscribe("bundle-changed", () => {
    renderEditorHighlightAndGutter();
    renderSidebar();
    updateStatusBar();
  });

  rebuildVfsFromBundle();
}
