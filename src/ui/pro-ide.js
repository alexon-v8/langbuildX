/**
 * langbuildX — Phase 9 Pro IDE Workbench Shell
 * Zero-CDN VS Code-inspired dual-mode workspace:
 * Activity Bar, Explorer (VFS), Grammar Summary, Cross-File Search,
 * Time-Travel Debugger, Test Explorer, Multi-Tab + Split Editor,
 * Dynamic IR Highlighter, IntelliSense, Find & Replace, Canvas Minimap,
 * Resizable Bottom Workbench (Problems, Output, AST, JS, REPL), and Status Bar.
 */

import { validateIR, cloneIR } from "../ir-schema.js";
import { compile, compileReplLine } from "../compiler.js";
import { runInSandboxAsync } from "../sandbox.js";
import {
  isProtectedFile,
  createDefaultVfs,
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
import { getState, el, subscribe, scheduleSave, showToast, setStatus } from "../state.js";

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
let openTabs = ["main.lbx", "language.ir.json"];
let activeFile = "main.lbx";
let activeSidebar = "explorer";
let sidebarCollapsed = false;
let bottomCollapsed = false;
let activeBottomTab = "problems";
let bottomHeight = 210;
let splitOpen = false;
let splitMode = "js"; // "js" | "ir"
let minimapVisible = true;
let findBarOpen = false;
let findCase = false;
let findRegex = false;
let acItems = [];
let acIndex = 0;
let acOpen = false;
let replLog = [];
let replEnv = {};
let replVars = new Set();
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
  onIrSynced: () => {},
};
const dom = {};

function ensureVfs() {
  const state = getState();
  if (!vfs) {
    vfs = loadVfs();
    if (!vfs || !vfs.files || typeof vfs.files !== "object") {
      vfs = createDefaultVfs(state.activeIR, getEditorValue());
      saveVfs(vfs);
    }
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

function setActiveFileContent(nextContent, { syncIr = true, fromSimple = false } = {}) {
  const store = ensureVfs();
  commitVfs(upsertFile(store, activeFile, nextContent));

  const state = getState();
  if (activeFile === "main.lbx" && !fromSimple) {
    setEditorValue(nextContent);
    scheduleSave();
  } else if (activeFile === "language.ir.json" && syncIr) {
    try {
      const parsed = JSON.parse(nextContent);
      const check = validateIR(parsed);
      if (check.valid) {
        state.activeIR = cloneIR(parsed);
        problems = problems.filter((p) => p.source !== "ir");
        syncJsonAndTests();
        scheduleSave();
        hooks.onIrSynced?.();
      } else {
        problems = [
          {
            source: "ir",
            line: 1,
            message: `IR Schema: ${check.errors[0]}`,
            severity: "error",
          },
          ...problems.filter((p) => p.source !== "ir"),
        ];
      }
    } catch (err) {
      problems = [
        {
          source: "ir",
          line: 1,
          message: `Invalid JSON: ${err.message}`,
          severity: "error",
        },
        ...problems.filter((p) => p.source !== "ir"),
      ];
    }
    renderBottomPanel();
    renderStatusBar();
  } else if (activeFile === "tests.json") {
    try {
      const parsed = JSON.parse(nextContent);
      if (Array.isArray(parsed)) {
        state.activeIR.tests = parsed;
        syncJsonAndTests();
        scheduleSave();
      }
    } catch {
      // Keep editing until valid JSON
    }
  }
}

function syncFromStateToVfs() {
  const state = getState();
  let store = ensureVfs();
  const mainCode = getEditorValue();
  store = upsertFile(store, "main.lbx", mainCode);
  store = upsertFile(store, "language.ir.json", JSON.stringify(state.activeIR, null, 2));
  store = upsertFile(store, "tests.json", JSON.stringify(state.activeIR.tests || [], null, 2));
  commitVfs(store);
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getCursorPosInfo(textarea) {
  const pos = textarea?.selectionStart ?? 0;
  const before = (textarea?.value ?? "").slice(0, pos);
  const lines = before.split("\n");
  return { line: lines.length, col: lines[lines.length - 1].length + 1 };
}

function jumpToLine(lineNo, fileName = null) {
  if (fileName && fileName !== activeFile) {
    openFileInTab(fileName);
  }
  const ta = dom.textarea;
  if (!ta) return;
  const target = Math.max(1, Number(lineNo) || 1);
  const lines = ta.value.split("\n");
  let idx = 0;
  for (let i = 0; i < Math.min(target - 1, lines.length - 1); i++) {
    idx += lines[i].length + 1;
  }
  ta.focus();
  ta.setSelectionRange(idx, idx);
  const approxTop = Math.max(0, (target - 3) * 20.15);
  ta.scrollTop = approxTop;
  syncEditorVisuals();
}

export function openFileInTab(name) {
  const store = ensureVfs();
  if (!getFile(store, name)) return;
  if (!openTabs.includes(name)) openTabs.push(name);
  activeFile = name;
  renderTabs();
  loadActiveIntoEditor();
  renderSidebar();
}

function closeTab(name) {
  if (openTabs.length <= 1) return;
  openTabs = openTabs.filter((t) => t !== name);
  if (activeFile === name) {
    activeFile = openTabs[openTabs.length - 1];
    loadActiveIntoEditor();
  }
  renderTabs();
  renderSidebar();
}

function loadActiveIntoEditor() {
  if (!dom.textarea) return;
  const content = getActiveContent();
  if (dom.textarea.value !== content) {
    dom.textarea.value = content;
  }
  syncEditorVisuals();
}

function renderMinimapCanvas() {
  if (!minimapVisible || !dom.minimapCanvas || !dom.textarea) return;
  const state = getState();
  const pausedLine = state.debugSession?.frames?.[state.debugSession.cursor]?.line ?? null;
  const { line } = getCursorPosInfo(dom.textarea);
  renderMinimap(dom.minimapCanvas, dom.textarea.value, state.activeIR, {
    activeLine: pausedLine || line,
    errorLine: activeFile === "main.lbx" ? state.errorLine : null,
    breakpoints: activeFile === "main.lbx" ? state.breakpoints : new Set(),
  });
}

function syncEditorVisuals() {
  if (!dom.textarea || !dom.highlightPre || !dom.gutter) return;
  const state = getState();
  const code = dom.textarea.value;
  const isCodeFile = activeFile.endsWith(".lbx");

  if (isCodeFile) {
    dom.highlightPre.innerHTML = highlightCodeHTML(code, state.activeIR, {
      errorLine: activeFile === "main.lbx" ? state.errorLine : null,
    }) + "\n";
  } else {
    dom.highlightPre.innerHTML = escapeHtml(code) + "\n";
  }

  dom.highlightPre.scrollTop = dom.textarea.scrollTop;
  dom.highlightPre.scrollLeft = dom.textarea.scrollLeft;

  const lines = code.split("\n");
  const { line: cursorLine, col: cursorCol } = getCursorPosInfo(dom.textarea);
  const pausedLine =
    activeFile === "main.lbx" && state.debugSession?.frames?.length
      ? state.debugSession.frames[state.debugSession.cursor]?.line ?? null
      : null;

  const frag = document.createDocumentFragment();
  for (let i = 1; i <= Math.max(1, lines.length); i++) {
    const hasBp = activeFile === "main.lbx" && state.breakpoints.has(i);
    const isErr = activeFile === "main.lbx" && state.errorLine === i;
    const isPaused = pausedLine === i;
    const isAct = cursorLine === i;
    const row = el(
      "div",
      `ide-gutter-line${hasBp ? " has-bp" : ""}${isErr ? " is-error" : ""}${isPaused ? " is-paused" : ""}${isAct ? " is-active" : ""}`
    );
    row.dataset.line = String(i);
    row.title = activeFile === "main.lbx" ? `Toggle breakpoint on line ${i}` : `Line ${i}`;
    row.appendChild(el("span", "ide-bp-dot"));
    row.appendChild(el("span", null, String(i)));
    row.addEventListener("click", () => {
      if (activeFile !== "main.lbx") return;
      if (state.breakpoints.has(i)) state.breakpoints.delete(i);
      else state.breakpoints.add(i);
      syncEditorVisuals();
      if (activeSidebar === "debug") renderSidebar();
    });
    frag.appendChild(row);
  }
  dom.gutter.innerHTML = "";
  dom.gutter.appendChild(frag);
  dom.gutter.scrollTop = dom.textarea.scrollTop;

  if (dom.cursorStatus) {
    dom.cursorStatus.textContent = `Ln ${cursorLine}, Col ${cursorCol}`;
  }
  renderMinimapCanvas();
  renderSplitPane();
}

function updateLiveCompileProblems() {
  const state = getState();
  const src = activeFile === "main.lbx" ? dom.textarea?.value ?? getEditorValue() : getEditorValue();
  const compiled = compile(src, state.activeIR, { debug: true });
  state.lastCompiled = compiled;
  state.lastAst = compiled.ast || [];
  const nextProblems = problems.filter((p) => p.source === "ir");
  if (!compiled.ok && compiled.error) {
    nextProblems.unshift({
      source: "main.lbx",
      line: compiled.error.line || 1,
      message: compiled.error.message,
      severity: "error",
    });
    state.errorLine = compiled.error.line || 1;
  } else {
    state.errorLine = null;
  }
  problems = nextProblems;
}

/* ==================== Autocomplete (IntelliSense) ==================== */
function hideAutocomplete() {
  acOpen = false;
  acItems = [];
  if (dom.acPopup) dom.acPopup.hidden = true;
}

function triggerAutocomplete() {
  if (!dom.textarea || !dom.acPopup || !activeFile.endsWith(".lbx")) {
    return hideAutocomplete();
  }
  const state = getState();
  const suggestions = getAutocompleteSuggestions(
    dom.textarea.value,
    dom.textarea.selectionStart || 0,
    state.activeIR
  );
  if (!suggestions || suggestions.length === 0) {
    return hideAutocomplete();
  }
  acItems = suggestions.slice(0, 12);
  acIndex = 0;
  acOpen = true;
  renderAutocomplete();
}

function renderAutocomplete() {
  if (!dom.acPopup || !dom.textarea) return;
  dom.acPopup.innerHTML = "";
  acItems.forEach((item, idx) => {
    const row = el("div", `ide-ac-item${idx === acIndex ? " is-selected" : ""}`);
    row.dataset.index = String(idx);
    row.appendChild(el("span", null, item.label || item.insertText || ""));
    row.appendChild(el("span", "ide-ac-kind", item.kind || "kw"));
    row.addEventListener("mousedown", (e) => {
      e.preventDefault();
      applyAutocomplete(idx);
    });
    dom.acPopup.appendChild(row);
  });

  const { line, col } = getCursorPosInfo(dom.textarea);
  const top = Math.min(240, Math.max(24, (line - 1) * 20.15 - dom.textarea.scrollTop + 34));
  const left = Math.min(360, Math.max(58, 52 + (col - 1) * 7.8 - dom.textarea.scrollLeft));
  dom.acPopup.style.top = `${top}px`;
  dom.acPopup.style.left = `${left}px`;
  dom.acPopup.hidden = false;
}

function applyAutocomplete(index = acIndex) {
  const item = acItems[index];
  if (!item || !dom.textarea) return hideAutocomplete();
  const val = dom.textarea.value;
  const cursor = dom.textarea.selectionStart || 0;
  const before = val.slice(0, cursor);
  const after = val.slice(cursor);
  const wordMatch = before.match(/[\p{L}\p{N}_]+$/u);
  const replaceStart = wordMatch ? cursor - wordMatch[0].length : cursor;
  const insert = item.insertText ?? item.label ?? "";
  dom.textarea.value = val.slice(0, replaceStart) + insert + after;
  const nextPos = replaceStart + insert.length;
  dom.textarea.setSelectionRange(nextPos, nextPos);
  setActiveFileContent(dom.textarea.value);
  updateLiveCompileProblems();
  syncEditorVisuals();
  renderBottomPanel();
  renderStatusBar();
  hideAutocomplete();
}

/* ==================== Find & Replace Bar ==================== */
export function toggleFindBar(showReplace = false) {
  findBarOpen = !findBarOpen || showReplace;
  if (dom.findBar) {
    dom.findBar.hidden = !findBarOpen;
    if (findBarOpen) {
      dom.findInput?.focus();
      updateFindCount();
    }
  }
}

function buildFindRegex(query, caseSensitive, useRegex) {
  if (!query) return null;
  try {
    const flags = caseSensitive ? "g" : "gi";
    const pattern = useRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

function updateFindCount() {
  if (!dom.findCount || !dom.textarea) return;
  const re = buildFindRegex(dom.findInput?.value || "", findCase, findRegex);
  if (!re) {
    dom.findCount.textContent = "0 matches";
    return;
  }
  const matches = dom.textarea.value.match(re);
  dom.findCount.textContent = `${matches ? matches.length : 0} matches`;
}

function findNextMatch() {
  if (!dom.textarea) return;
  const re = buildFindRegex(dom.findInput?.value || "", findCase, findRegex);
  if (!re) return;
  const val = dom.textarea.value;
  re.lastIndex = dom.textarea.selectionEnd || 0;
  let m = re.exec(val);
  if (!m) {
    re.lastIndex = 0;
    m = re.exec(val);
  }
  if (m) {
    dom.textarea.focus();
    dom.textarea.setSelectionRange(m.index, m.index + m[0].length);
    syncEditorVisuals();
  }
  updateFindCount();
}

function replaceAllMatches() {
  if (!dom.textarea) return;
  const re = buildFindRegex(dom.findInput?.value || "", findCase, findRegex);
  if (!re) return;
  const nextVal = dom.textarea.value.replace(re, dom.replaceInput?.value || "");
  dom.textarea.value = nextVal;
  setActiveFileContent(nextVal);
  updateLiveCompileProblems();
  syncEditorVisuals();
  updateFindCount();
}

/* ==================== Time-Travel Debugger ==================== */
export async function startDebugSession() {
  const state = getState();
  syncFromStateToVfs();
  const source = getFile(ensureVfs(), "main.lbx")?.content ?? getEditorValue();
  const compiled = compile(source, state.activeIR, { debug: true });
  state.lastCompiled = compiled;
  state.lastAst = compiled.ast || [];

  if (!compiled.ok) {
    state.errorLine = compiled.error.line;
    problems = [{ source: "main.lbx", line: compiled.error.line, message: compiled.error.message, severity: "error" }];
    activeBottomTab = "problems";
    bottomCollapsed = false;
    renderBottomPanel();
    syncEditorVisuals();
    renderStatusBar();
    showToast(`Fix line ${compiled.error.line} before debugging.`, "error");
    return;
  }

  const res = await runInSandboxAsync(compiled.code, { debug: true });
  const trace = Array.isArray(res.trace) ? res.trace : [];
  state.lastOutput = res.output || [];
  state.lastEnv = res.finalEnv ? { ...res.finalEnv } : {};
  replEnv = { ...state.lastEnv };
  replVars = new Set(Object.keys(replEnv));

  let startIdx = 0;
  if (state.breakpoints.size > 0 && trace.length > 0) {
    const bpIdx = trace.findIndex((f) => state.breakpoints.has(f.line));
    if (bpIdx >= 0) startIdx = bpIdx;
  }

  state.debugSession = {
    active: true,
    frames: trace,
    cursor: startIdx,
    output: res.output || [],
    ok: res.ok,
    error: res.error || null,
  };

  activeSidebar = "debug";
  sidebarCollapsed = false;
  if (activeFile !== "main.lbx") openFileInTab("main.lbx");
  if (trace[startIdx]?.line) jumpToLine(trace[startIdx].line, "main.lbx");
  setStatus(trace.length ? `Debugging Step ${startIdx + 1}/${trace.length}` : "Debug complete", "ok");
  renderSidebar();
  renderBottomPanel();
  syncEditorVisuals();
  renderStatusBar();
}

export function debugStepForward() {
  const s = getState().debugSession;
  if (!s || !s.frames.length) return;
  if (s.cursor < s.frames.length - 1) s.cursor += 1;
  jumpToLine(s.frames[s.cursor].line, "main.lbx");
  renderSidebar();
  syncEditorVisuals();
}

export function debugStepBack() {
  const s = getState().debugSession;
  if (!s || !s.frames.length) return;
  if (s.cursor > 0) s.cursor -= 1;
  jumpToLine(s.frames[s.cursor].line, "main.lbx");
  renderSidebar();
  syncEditorVisuals();
}

export function debugContinue() {
  const state = getState();
  const s = state.debugSession;
  if (!s || !s.frames.length) return;
  let nextIdx = -1;
  for (let i = s.cursor + 1; i < s.frames.length; i++) {
    if (state.breakpoints.has(s.frames[i].line)) {
      nextIdx = i;
      break;
    }
  }
  s.cursor = nextIdx >= 0 ? nextIdx : s.frames.length - 1;
  jumpToLine(s.frames[s.cursor].line, "main.lbx");
  renderSidebar();
  syncEditorVisuals();
}

export function debugStop() {
  getState().debugSession = null;
  setStatus("Ready", "ready");
  renderSidebar();
  syncEditorVisuals();
}

/* ==================== Rendering Panels ==================== */
function renderTabs() {
  if (!dom.tabsList) return;
  dom.tabsList.innerHTML = "";
  for (const name of openTabs) {
    const tab = el("div", `ide-tab${name === activeFile ? " is-active" : ""}`);
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(name === activeFile));
    const label = el("span", null, name);
    tab.appendChild(label);
    if (openTabs.length > 1) {
      const closeBtn = el("button", "ide-tab-close", "×");
      closeBtn.type = "button";
      closeBtn.title = `Close ${name}`;
      closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        closeTab(name);
      });
      tab.appendChild(closeBtn);
    }
    tab.addEventListener("click", () => openFileInTab(name));
    dom.tabsList.appendChild(tab);
  }
}

function renderSplitPane() {
  if (!dom.splitContainer || !dom.splitPane || !dom.splitPre) return;
  dom.splitContainer.classList.toggle("is-split", splitOpen);
  dom.splitPane.hidden = !splitOpen;
  if (!splitOpen) return;
  const state = getState();
  if (dom.splitTitle) {
    dom.splitTitle.textContent = splitMode === "ir" ? "language.ir.json (Live)" : "Generated JS (Preview)";
  }
  if (splitMode === "ir") {
    dom.splitPre.textContent = JSON.stringify(state.activeIR, null, 2);
  } else {
    const compiled = state.lastCompiled || compile(getEditorValue(), state.activeIR);
    dom.splitPre.textContent = formatGeneratedJsWithLineMap(compiled.code, compiled.lineMap || {});
  }
}

function renderSidebar() {
  if (!dom.sidebar || !dom.mainRow) return;
  dom.mainRow.classList.toggle("sidebar-collapsed", sidebarCollapsed);
  for (const btn of dom.activityBtns || []) {
    btn.setAttribute("aria-pressed", String(!sidebarCollapsed && btn.dataset.sidebar === activeSidebar));
  }
  if (sidebarCollapsed) return;

  dom.sidebarHeadTitle.textContent = activeSidebar.toUpperCase();
  dom.sidebarActions.innerHTML = "";
  dom.sidebarBody.innerHTML = "";

  const state = getState();
  const store = ensureVfs();

  if (activeSidebar === "explorer") {
    const newBtn = el("button", "ide-mini-btn is-primary", "+ New");
    newBtn.type = "button";
    newBtn.addEventListener("click", () => {
      const name = prompt("New file name (e.g. demo.lbx):", `script-${Date.now().toString().slice(-3)}.lbx`);
      if (!name || !name.trim()) return;
      const cleanName = name.trim();
      try {
        commitVfs(createFile(ensureVfs(), cleanName, ""));
        openFileInTab(cleanName);
      } catch (err) {
        showToast(err.message || "Could not create file", "error");
      }
    });
    dom.sidebarActions.appendChild(newBtn);

    for (const file of listFiles(store)) {
      const name = typeof file === "string" ? file : file.name;
      const row = el("div", `ide-file-row${name === activeFile ? " is-active" : ""}`);
      row.appendChild(el("span", "ide-file-name", name));
      const acts = el("span", "ide-file-actions");

      const dupBtn = el("button", "ide-icon-tiny", "⧉");
      dupBtn.type = "button";
      dupBtn.title = `Duplicate ${name}`;
      dupBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        try {
          const prev = ensureVfs();
          const prevNames = new Set(Object.keys(prev.files || {}));
          const next = duplicateFile(prev, name);
          commitVfs(next);
          const created = Object.keys(next.files || {}).find((k) => !prevNames.has(k));
          openFileInTab(created || name);
        } catch (err) {
          showToast(err.message || "Duplicate failed", "error");
        }
      });
      acts.appendChild(dupBtn);

      if (!isProtectedFile(name)) {
        const renBtn = el("button", "ide-icon-tiny", "✎");
        renBtn.type = "button";
        renBtn.title = `Rename ${name}`;
        renBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const next = prompt("Rename file to:", name);
          if (!next || next.trim() === name) return;
          const cleanNext = next.trim();
          try {
            commitVfs(renameFile(ensureVfs(), name, cleanNext));
            openTabs = openTabs.map((t) => (t === name ? cleanNext : t));
            if (activeFile === name) activeFile = cleanNext;
            renderTabs();
            renderSidebar();
          } catch (err) {
            showToast(err.message || "Rename failed", "error");
          }
        });
        acts.appendChild(renBtn);

        const delBtn = el("button", "ide-icon-tiny", "×");
        delBtn.type = "button";
        delBtn.title = `Delete ${name}`;
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          try {
            commitVfs(deleteFile(ensureVfs(), name));
            closeTab(name);
            renderSidebar();
          } catch (err) {
            showToast(err.message || "Delete failed", "error");
          }
        });
        acts.appendChild(delBtn);
      }

      row.appendChild(acts);
      row.addEventListener("click", () => openFileInTab(name));
      dom.sidebarBody.appendChild(row);
    }
  } else if (activeSidebar === "grammar") {
    const editBtn = el("button", "ide-mini-btn is-primary", "Open IR");
    editBtn.type = "button";
    editBtn.addEventListener("click", () => openFileInTab("language.ir.json"));
    dom.sidebarActions.appendChild(editBtn);

    const studioBtn = el("button", "ide-mini-btn", "Visual Studio");
    studioBtn.type = "button";
    studioBtn.addEventListener("click", () => hooks.onSwitchMode?.("simple"));
    dom.sidebarBody.appendChild(studioBtn);

    for (const rule of state.activeIR.rules || []) {
      const card = el("div", "ide-rule-card");
      const head = el("div", "ide-rule-card-head");
      head.appendChild(el("span", null, rule.action || "RULE"));
      head.appendChild(el("span", null, rule.id || ""));
      card.appendChild(head);
      card.appendChild(el("code", null, rule.pattern || ""));
      dom.sidebarBody.appendChild(card);
    }
  } else if (activeSidebar === "search") {
    const qInput = el("input", "ide-input");
    qInput.placeholder = "Search across project files...";
    qInput.value = searchQuery;
    const rInput = el("input", "ide-input");
    rInput.placeholder = "Replace with...";
    rInput.value = searchReplace;

    const optsRow = el("div", "ide-debug-toolbar");
    const caseBtn = el("button", `ide-mini-btn${searchCase ? " is-primary" : ""}`, "Aa");
    caseBtn.type = "button";
    caseBtn.title = "Case sensitive";
    caseBtn.addEventListener("click", () => { searchCase = !searchCase; renderSidebar(); });
    const reBtn = el("button", `ide-mini-btn${searchRegex ? " is-primary" : ""}`, ".*");
    reBtn.type = "button";
    reBtn.title = "Use regex";
    reBtn.addEventListener("click", () => { searchRegex = !searchRegex; renderSidebar(); });
    const repBtn = el("button", "ide-mini-btn", "Replace All");
    repBtn.type = "button";
    repBtn.addEventListener("click", () => {
      if (!searchQuery) return;
      const res = replaceInProjectFiles(ensureVfs(), searchQuery, searchReplace, { caseSensitive: searchCase, regex: searchRegex });
      commitVfs(res.vfs);
      loadActiveIntoEditor();
      showToast(`Replaced ${res?.totalReplacements ?? 0} match(es).`, "info");
      renderSidebar();
    });
    optsRow.append(caseBtn, reBtn, repBtn);

    const resultsEl = el("div", "ide-search-results");
    const renderMatches = () => {
      resultsEl.innerHTML = "";
      if (!searchQuery) return;
      const matches = searchProjectFiles(store, searchQuery, { caseSensitive: searchCase, regex: searchRegex }) || [];
      resultsEl.appendChild(el("div", "ide-section-label", `${matches.length} match${matches.length === 1 ? "" : "es"}`));
      for (const m of matches.slice(0, 80)) {
        const row = el("div", "ide-search-match");
        row.appendChild(el("span", "ide-search-match-meta", `${m.file}:${m.line}`));
        row.appendChild(el("span", "ide-search-match-text", (m.text || m.preview || "").trim()));
        row.addEventListener("click", () => jumpToLine(m.line, m.file));
        resultsEl.appendChild(row);
      }
    };

    qInput.addEventListener("input", () => { searchQuery = qInput.value; renderMatches(); });
    rInput.addEventListener("input", () => { searchReplace = rInput.value; });
    dom.sidebarBody.append(qInput, rInput, optsRow, resultsEl);
    renderMatches();
  } else if (activeSidebar === "debug") {
    const dbgBtn = el("button", "ide-mini-btn is-primary", "Debug");
    dbgBtn.type = "button";
    dbgBtn.addEventListener("click", startDebugSession);
    dom.sidebarActions.appendChild(dbgBtn);

    const tb = el("div", "ide-debug-toolbar");
    const contBtn = el("button", "ide-mini-btn", "Continue (F5)");
    contBtn.type = "button";
    contBtn.addEventListener("click", debugContinue);
    const fwdBtn = el("button", "ide-mini-btn", "Step Forward");
    fwdBtn.type = "button";
    fwdBtn.title = "Step Forward (F10)";
    fwdBtn.addEventListener("click", debugStepForward);
    const backBtn = el("button", "ide-mini-btn", "Step Back");
    backBtn.type = "button";
    backBtn.addEventListener("click", debugStepBack);
    const stopBtn = el("button", "ide-mini-btn is-danger", "Stop");
    stopBtn.type = "button";
    stopBtn.title = "Stop Debug (Shift+F5)";
    stopBtn.addEventListener("click", debugStop);
    tb.append(contBtn, fwdBtn, backBtn, stopBtn);
    dom.sidebarBody.appendChild(tb);

    const s = state.debugSession;
    const frame = s?.frames?.[s.cursor];
    const stepText = s?.frames?.length ? `Step ${s.cursor + 1} / ${s.frames.length} · Line ${frame?.line ?? "-"}` : "Not paused — click Debug";
    dom.sidebarBody.appendChild(el("div", "ide-step-pill", stepText));

    dom.sidebarBody.appendChild(el("div", "ide-section-label", "Variables (__env)"));
    const envObj = frame?.envSnapshot || state.lastEnv || {};
    const keys = Object.keys(envObj);
    if (!keys.length) {
      dom.sidebarBody.appendChild(el("div", "helper-text", "No variables captured yet."));
    } else {
      for (const k of keys) {
        const vr = el("div", "ide-var-row");
        vr.appendChild(el("span", "ide-var-key", k));
        vr.appendChild(el("span", "ide-var-val", JSON.stringify(envObj[k])));
        dom.sidebarBody.appendChild(vr);
      }
    }

    dom.sidebarBody.appendChild(el("div", "ide-section-label", "Breakpoints"));
    const bps = Array.from(state.breakpoints).sort((a, b) => a - b);
    if (!bps.length) {
      dom.sidebarBody.appendChild(el("div", "helper-text", "Click line gutter to add breakpoints."));
    } else {
      for (const ln of bps) {
        const br = el("div", "ide-bp-row");
        const lnBtn = el("button", "ide-icon-tiny", `main.lbx:${ln}`);
        lnBtn.type = "button";
        lnBtn.addEventListener("click", () => jumpToLine(ln, "main.lbx"));
        const rmBtn = el("button", "ide-icon-tiny", "×");
        rmBtn.type = "button";
        rmBtn.addEventListener("click", () => {
          state.breakpoints.delete(ln);
          syncEditorVisuals();
          renderSidebar();
        });
        br.append(lnBtn, rmBtn);
        dom.sidebarBody.appendChild(br);
      }
    }
  } else if (activeSidebar === "tests") {
    const runAllBtn = el("button", "ide-mini-btn is-primary", "Run All");
    runAllBtn.type = "button";
    runAllBtn.addEventListener("click", async () => {
      for (let i = 0; i < (state.activeIR.tests || []).length; i++) {
        await runSingleTest(i);
      }
      renderSidebar();
    });
    dom.sidebarActions.appendChild(runAllBtn);

    const addBtn = el("button", "ide-mini-btn", "+ Add Test");
    addBtn.type = "button";
    addBtn.addEventListener("click", () => {
      const name = prompt("Test name:", "Custom Test");
      if (!name) return;
      state.activeIR.tests = state.activeIR.tests || [];
      state.activeIR.tests.push({ name, code: getEditorValue(), expectedOutput: [...(state.lastOutput || [])] });
      syncFromStateToVfs();
      syncJsonAndTests();
      scheduleSave();
      renderSidebar();
    });
    dom.sidebarBody.appendChild(addBtn);

    (state.activeIR.tests || []).forEach((t, idx) => {
      const card = el("div", "ide-rule-card");
      const head = el("div", "ide-rule-card-head");
      const r = testResults[idx];
      head.appendChild(el("span", null, `${t.name}${r ? (r.ok ? " ✓" : " ✗") : ""}`));
      const play = el("button", "ide-mini-btn", "▶");
      play.type = "button";
      play.addEventListener("click", async () => { await runSingleTest(idx); renderSidebar(); });
      head.appendChild(play);
      card.appendChild(head);
      if (r && !r.ok) card.appendChild(el("code", null, r.detail));
      dom.sidebarBody.appendChild(card);
    });
  } else if (activeSidebar === "ai") {
    const note = el("div", "helper-text", "Open the full AI Architect drawer to synthesize rules, tweak keywords, or auto-fix errors.");
    const openBtn = el("button", "ide-mini-btn is-primary", "Open AI Architect");
    openBtn.type = "button";
    openBtn.addEventListener("click", () => hooks.onOpenAi?.());
    dom.sidebarBody.append(note, openBtn);
  }
}

async function runSingleTest(idx) {
  const state = getState();
  const t = (state.activeIR.tests || [])[idx];
  if (!t) return;
  const compiled = compile(t.code, state.activeIR);
  if (!compiled.ok) {
    testResults[idx] = { ok: false, detail: `Compile L${compiled.error.line}: ${compiled.error.message}` };
    return;
  }
  const res = await runInSandboxAsync(compiled.code);
  if (!res.ok) {
    testResults[idx] = { ok: false, detail: `Runtime L${res.error.line}: ${res.error.message}` };
    return;
  }
  const exp = (t.expectedOutput || []).map(String);
  const act = (res.output || []).map(String);
  const ok = exp.length === act.length && exp.every((v, i) => v === act[i]);
  testResults[idx] = { ok, detail: ok ? "" : `Expected ${JSON.stringify(exp)} got ${JSON.stringify(act)}` };
}

function renderBottomPanel() {
  if (!dom.center || !dom.bottomBody) return;
  dom.center.classList.toggle("bottom-collapsed", bottomCollapsed);
  dom.center.style.setProperty("--ide-bottom-h", `${bottomHeight}px`);

  for (const tab of dom.bottomTabs || []) {
    tab.setAttribute("aria-selected", String(tab.dataset.bottomTab === activeBottomTab));
  }
  if (dom.probBadge) {
    dom.probBadge.textContent = String(problems.length);
    dom.probBadge.classList.toggle("has-error", problems.length > 0);
  }
  if (bottomCollapsed) return;

  const state = getState();
  dom.bottomBody.innerHTML = "";

  if (activeBottomTab === "problems") {
    if (!problems.length) {
      dom.bottomBody.appendChild(el("div", "helper-text", "No problems detected."));
    } else {
      for (const p of problems) {
        const row = el("div", "ide-problem-row");
        row.appendChild(el("span", "ide-badge-count has-error", `L${p.line}`));
        row.appendChild(el("span", null, `${p.source}: ${p.message}`));
        row.addEventListener("click", () => jumpToLine(p.line, p.source === "ir" ? "language.ir.json" : "main.lbx"));
        dom.bottomBody.appendChild(row);
      }
    }
  } else if (activeBottomTab === "output") {
    const out = state.debugSession?.output || state.lastOutput || [];
    if (!out.length) {
      dom.bottomBody.appendChild(el("div", "helper-text", "Press Run or Debug to view output."));
    } else {
      for (const line of out) {
        dom.bottomBody.appendChild(el("div", null, String(line)));
      }
    }
  } else if (activeBottomTab === "ast") {
    const ast = state.lastAst || state.lastCompiled?.ast || [];
    if (!ast.length) {
      dom.bottomBody.appendChild(el("div", "helper-text", "Compile or Run code to inspect Tokens & AST."));
    } else {
      const table = el("table", "ide-ast-table");
      const thead = el("thead");
      const hr = el("tr");
      for (const h of ["Line", "Rule", "Action", "Slots"]) hr.appendChild(el("th", null, h));
      thead.appendChild(hr);
      const tbody = el("tbody");
      for (const node of ast) {
        const tr = el("tr");
        tr.appendChild(el("td", null, String(node.line ?? "")));
        tr.appendChild(el("td", null, String(node.ruleId ?? "")));
        tr.appendChild(el("td", null, String(node.action ?? "")));
        tr.appendChild(el("td", null, JSON.stringify(node.slots ?? {})));
        tbody.appendChild(tr);
      }
      table.append(thead, tbody);
      dom.bottomBody.appendChild(table);
    }
  } else if (activeBottomTab === "js") {
    const compiled = state.lastCompiled || compile(getEditorValue(), state.activeIR);
    dom.bottomBody.appendChild(el("pre", "ide-split-pre", formatGeneratedJsWithLineMap(compiled.code, compiled.lineMap || {})));
  } else if (activeBottomTab === "repl") {
    const wrap = el("div", "ide-repl-wrap");
    const log = el("div", "ide-repl-log");
    for (const entry of replLog) {
      log.appendChild(el("div", `ide-repl-line-${entry.kind}`, entry.text));
    }
    const row = el("div", "ide-repl-input-row");
    row.appendChild(el("span", "ide-repl-prompt", ">"));
    const inp = el("input", "ide-repl-input");
    inp.placeholder = "Type a single line in your language and press Enter...";
    inp.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter") return;
      const line = inp.value.trim();
      if (!line) return;
      inp.value = "";
      replLog.push({ kind: "in", text: `> ${line}` });
      const compiled = compileReplLine(line, state.activeIR, Array.from(replVars));
      if (!compiled.ok) {
        replLog.push({ kind: "err", text: compiled.error?.message || "Syntax error" });
      } else {
        const res = await runInSandboxAsync(compiled.code, { initialEnv: replEnv });
        if (!res.ok) {
          replLog.push({ kind: "err", text: res.error?.message || "Runtime error" });
        } else {
          if (res.finalEnv && typeof res.finalEnv === "object") {
            replEnv = { ...res.finalEnv };
            state.lastEnv = { ...replEnv };
            for (const k of Object.keys(replEnv)) replVars.add(k);
          }
          for (const outLine of res.output || []) {
            replLog.push({ kind: "out", text: String(outLine) });
          }
          if (!(res.output || []).length) {
            replLog.push({ kind: "out", text: "ok" });
          }
        }
      }
      renderBottomPanel();
    });
    row.appendChild(inp);
    wrap.append(log, row);
    dom.bottomBody.appendChild(wrap);
    inp.focus();
  }
}

function renderStatusBar() {
  const state = getState();
  if (dom.langStatus) {
    dom.langStatus.textContent = `${state.activeIR.meta?.name || "Untitled"} · ${state.activeIR.meta?.paradigm || "procedural"}`;
  }
  if (dom.probStatus) {
    dom.probStatus.textContent = `⊗ ${problems.length}`;
  }
  if (dom.brainStatus) {
    dom.brainStatus.textContent = state.brain === "builtin" ? "⚡ Auto-AI" : `🧠 ${state.brain}`;
  }
  if (dom.blockStatus) {
    dom.blockStatus.textContent = state.activeIR.syntax?.blockStyle || "indent";
  }
  if (dom.minimapBtn) {
    dom.minimapBtn.textContent = minimapVisible ? "Minimap: On" : "Minimap: Off";
  }
}

export function toggleSplitEditor() {
  splitOpen = !splitOpen;
  renderSplitPane();
}

export function toggleMinimap() {
  minimapVisible = !minimapVisible;
  if (dom.minimapWrap) dom.minimapWrap.hidden = !minimapVisible;
  renderMinimapCanvas();
  renderStatusBar();
}

export function toggleBottomPanel() {
  bottomCollapsed = !bottomCollapsed;
  renderBottomPanel();
}

export function createNewVfsFile() {
  const name = prompt("New file name (e.g. demo.lbx):", `note-${Date.now().toString().slice(-3)}.lbx`);
  if (!name || !name.trim()) return;
  const cleanName = name.trim();
  try {
    commitVfs(createFile(ensureVfs(), cleanName, ""));
    openFileInTab(cleanName);
  } catch (err) {
    showToast(err.message || "Could not create file", "error");
  }
}

export function syncProIde({ fromSimpleCode = false } = {}) {
  if (!shell) return;
  syncFromStateToVfs();
  if (fromSimpleCode && activeFile === "main.lbx" && dom.textarea) {
    dom.textarea.value = getEditorValue();
  } else if (activeFile === "language.ir.json" && dom.textarea) {
    dom.textarea.value = JSON.stringify(getState().activeIR, null, 2);
  }
  updateLiveCompileProblems();
  renderTabs();
  renderSidebar();
  syncEditorVisuals();
  renderBottomPanel();
  renderStatusBar();
}

export function initProIde(options = {}) {
  hooks = { ...hooks, ...options };
  shell = document.getElementById("pro-ide-shell");
  if (!shell) return;
  shell.innerHTML = "";

  const mainRow = el("div", "ide-main-row");
  dom.mainRow = mainRow;

  // Activity Bar
  const actBar = el("nav", "ide-activity-bar");
  actBar.setAttribute("aria-label", "Pro IDE Activity Bar");
  const topGrp = el("div", "ide-activity-group");
  dom.activityBtns = [];
  for (const [id, label] of [
    ["explorer", "Explorer"],
    ["grammar", "Grammar Studio"],
    ["search", "Search & Replace"],
    ["debug", "Run & Debug"],
    ["tests", "Test Explorer"],
    ["ai", "AI Architect"],
  ]) {
    const b = el("button", "ide-activity-btn");
    b.type = "button";
    b.dataset.sidebar = id;
    b.title = label;
    b.setAttribute("aria-label", label);
    b.appendChild(svgIcon(ICONS[id]));
    b.addEventListener("click", () => {
      if (!sidebarCollapsed && activeSidebar === id) sidebarCollapsed = true;
      else {
        sidebarCollapsed = false;
        activeSidebar = id;
      }
      renderSidebar();
    });
    topGrp.appendChild(b);
    dom.activityBtns.push(b);
  }
  const botGrp = el("div", "ide-activity-group");
  const gearBtn = el("button", "ide-activity-btn");
  gearBtn.type = "button";
  gearBtn.title = "Engine & Theme Settings";
  gearBtn.setAttribute("aria-label", "Engine & Theme Settings");
  gearBtn.appendChild(svgIcon(ICONS.settings));
  gearBtn.addEventListener("click", () => hooks.onOpenSettings?.());
  botGrp.appendChild(gearBtn);
  actBar.append(topGrp, botGrp);

  // Sidebar
  const sidebar = el("aside", "ide-sidebar");
  dom.sidebar = sidebar;
  const sHead = el("div", "ide-sidebar-head");
  dom.sidebarHeadTitle = el("span", null, "EXPLORER");
  dom.sidebarActions = el("div", "ide-sidebar-actions");
  sHead.append(dom.sidebarHeadTitle, dom.sidebarActions);
  dom.sidebarBody = el("div", "ide-sidebar-body");
  sidebar.append(sHead, dom.sidebarBody);

  // Center Workbench
  const center = el("div", "ide-center");
  dom.center = center;
  const editorGroup = el("div", "ide-editor-group");

  const tabbar = el("div", "ide-tabbar");
  dom.tabsList = el("div", "ide-tabs-list");
  dom.tabsList.setAttribute("role", "tablist");
  const tabActions = el("div", "ide-tabbar-actions");
  const splitBtn = el("button", "ide-mini-btn", "Split");
  splitBtn.type = "button";
  splitBtn.title = "Split Editor Right (Ctrl+\\)";
  splitBtn.addEventListener("click", toggleSplitEditor);
  const splitModeBtn = el("button", "ide-mini-btn", "JS/IR");
  splitModeBtn.type = "button";
  splitModeBtn.title = "Toggle split preview between Generated JS and language.ir.json";
  splitModeBtn.addEventListener("click", () => {
    splitMode = splitMode === "js" ? "ir" : "js";
    if (!splitOpen) splitOpen = true;
    renderSplitPane();
  });
  tabActions.append(splitModeBtn, splitBtn);
  tabbar.append(dom.tabsList, tabActions);

  // Find & Replace Bar
  const findBar = el("div", "ide-find-bar");
  findBar.hidden = true;
  dom.findBar = findBar;
  dom.findInput = el("input", "ide-find-input");
  dom.findInput.placeholder = "Find...";
  dom.replaceInput = el("input", "ide-find-input");
  dom.replaceInput.placeholder = "Replace...";
  dom.findCount = el("span", "ide-find-count", "0 matches");
  const fCaseBtn = el("button", "ide-mini-btn", "Aa");
  fCaseBtn.type = "button";
  fCaseBtn.addEventListener("click", () => { findCase = !findCase; fCaseBtn.classList.toggle("is-primary", findCase); updateFindCount(); });
  const fReBtn = el("button", "ide-mini-btn", ".*");
  fReBtn.type = "button";
  fReBtn.addEventListener("click", () => { findRegex = !findRegex; fReBtn.classList.toggle("is-primary", findRegex); updateFindCount(); });
  const fNextBtn = el("button", "ide-mini-btn", "Next");
  fNextBtn.type = "button";
  fNextBtn.addEventListener("click", findNextMatch);
  const fRepBtn = el("button", "ide-mini-btn", "Replace All");
  fRepBtn.type = "button";
  fRepBtn.addEventListener("click", replaceAllMatches);
  const fCloseBtn = el("button", "ide-icon-tiny", "×");
  fCloseBtn.type = "button";
  fCloseBtn.addEventListener("click", () => { findBarOpen = false; findBar.hidden = true; });
  dom.findInput.addEventListener("input", updateFindCount);
  dom.findInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); findNextMatch(); } });
  findBar.append(dom.findInput, dom.replaceInput, fCaseBtn, fReBtn, fNextBtn, fRepBtn, dom.findCount, fCloseBtn);

  // Split Container
  const splitContainer = el("div", "ide-editors-split");
  dom.splitContainer = splitContainer;

  const surface = el("div", "ide-editor-surface");
  dom.gutter = el("div", "ide-gutter");
  const codeStack = el("div", "ide-code-stack");
  dom.highlightPre = el("pre", "ide-highlight-pre");
  dom.highlightPre.setAttribute("aria-hidden", "true");
  dom.textarea = el("textarea", "ide-textarea");
  dom.textarea.id = "pro-code-editor";
  dom.textarea.spellcheck = false;
  dom.textarea.setAttribute("autocapitalize", "off");
  dom.textarea.setAttribute("autocomplete", "off");
  dom.textarea.setAttribute("autocorrect", "off");
  dom.textarea.setAttribute("aria-label", "Pro IDE code editor");
  codeStack.append(dom.highlightPre, dom.textarea);

  dom.minimapWrap = el("div", "ide-minimap-wrap");
  dom.minimapCanvas = el("canvas", "ide-minimap-canvas");
  dom.minimapCanvas.width = 84;
  dom.minimapCanvas.height = 480;
  dom.minimapCanvas.addEventListener("click", (e) => {
    if (!dom.textarea) return;
    const rect = dom.minimapCanvas.getBoundingClientRect();
    const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
    const totalLines = Math.max(1, dom.textarea.value.split("\n").length);
    jumpToLine(Math.max(1, Math.round(ratio * totalLines)));
  });
  dom.minimapWrap.appendChild(dom.minimapCanvas);

  dom.acPopup = el("div", "ide-ac-popup");
  dom.acPopup.hidden = true;
  surface.append(dom.gutter, codeStack, dom.minimapWrap, dom.acPopup);

  // Split Right Pane
  const splitPane = el("div", "ide-split-pane");
  splitPane.hidden = true;
  dom.splitPane = splitPane;
  const splitHead = el("div", "ide-split-head");
  dom.splitTitle = el("span", null, "Generated JS (Preview)");
  const splitClose = el("button", "ide-icon-tiny", "×");
  splitClose.type = "button";
  splitClose.addEventListener("click", () => { splitOpen = false; renderSplitPane(); });
  splitHead.append(dom.splitTitle, splitClose);
  dom.splitPre = el("pre", "ide-split-pre");
  splitPane.append(splitHead, dom.splitPre);

  splitContainer.append(surface, splitPane);
  editorGroup.append(tabbar, findBar, splitContainer);

  // Bottom Resizer
  const resizer = el("div", "ide-bottom-resizer");
  let dragging = false;
  resizer.addEventListener("pointerdown", (e) => {
    dragging = true;
    resizer.setPointerCapture(e.pointerId);
  });
  resizer.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const rect = center.getBoundingClientRect();
    bottomHeight = Math.max(110, Math.min(rect.height - 140, rect.bottom - e.clientY));
    center.style.setProperty("--ide-bottom-h", `${bottomHeight}px`);
  });
  resizer.addEventListener("pointerup", () => { dragging = false; });

  // Bottom Panel
  const bottomPanel = el("div", "ide-bottom-panel");
  const bottomTabs = el("div", "ide-bottom-tabs");
  const bTabGrp = el("div", "ide-bottom-tab-group");
  dom.bottomTabs = [];
  for (const [id, label] of [
    ["problems", "Problems"],
    ["output", "Output / Preview"],
    ["ast", "Tokens & AST"],
    ["js", "Generated JS"],
    ["repl", "Interactive REPL"],
  ]) {
    const t = el("button", "ide-bottom-tab");
    t.type = "button";
    t.dataset.bottomTab = id;
    t.appendChild(el("span", null, label));
    if (id === "problems") {
      dom.probBadge = el("span", "ide-badge-count", "0");
      t.appendChild(dom.probBadge);
    }
    t.addEventListener("click", () => {
      activeBottomTab = id;
      bottomCollapsed = false;
      renderBottomPanel();
    });
    bTabGrp.appendChild(t);
    dom.bottomTabs.push(t);
  }
  const bClose = el("button", "ide-icon-tiny", "⌄");
  bClose.type = "button";
  bClose.title = "Toggle Bottom Panel (Ctrl+J)";
  bClose.addEventListener("click", toggleBottomPanel);
  bottomTabs.append(bTabGrp, bClose);
  dom.bottomBody = el("div", "ide-bottom-body");
  bottomPanel.append(bottomTabs, dom.bottomBody);

  center.append(editorGroup, resizer, bottomPanel);
  mainRow.append(actBar, sidebar, center);

  // Status Bar
  const statusbar = el("footer", "ide-statusbar");
  const stLeft = el("div", "ide-status-left");
  dom.langStatus = el("button", "ide-status-item", "English-Like · procedural");
  dom.langStatus.type = "button";
  dom.probStatus = el("button", "ide-status-item", "⊗ 0");
  dom.probStatus.type = "button";
  dom.probStatus.addEventListener("click", () => { activeBottomTab = "problems"; bottomCollapsed = false; renderBottomPanel(); });
  dom.brainStatus = el("button", "ide-status-item", "⚡ Auto-AI");
  dom.brainStatus.type = "button";
  dom.brainStatus.addEventListener("click", () => hooks.onOpenSettings?.());
  stLeft.append(dom.langStatus, dom.probStatus, dom.brainStatus);

  const stRight = el("div", "ide-status-right");
  dom.cursorStatus = el("span", "ide-status-item", "Ln 1, Col 1");
  dom.blockStatus = el("span", "ide-status-item", "indent");
  const utf8 = el("span", "ide-status-item", "UTF-8");
  dom.minimapBtn = el("button", "ide-status-item", "Minimap: On");
  dom.minimapBtn.type = "button";
  dom.minimapBtn.addEventListener("click", toggleMinimap);
  const modeStatusBtn = el("button", "ide-status-item", "Switch to Simple");
  modeStatusBtn.type = "button";
  modeStatusBtn.title = "Toggle Simple / Pro IDE (Ctrl+Alt+P)";
  modeStatusBtn.addEventListener("click", () => hooks.onSwitchMode?.("simple"));
  stRight.append(dom.cursorStatus, dom.blockStatus, utf8, dom.minimapBtn, modeStatusBtn);

  statusbar.append(stLeft, stRight);
  shell.append(mainRow, statusbar);

  // Editor events
  dom.textarea.addEventListener("input", () => {
    setActiveFileContent(dom.textarea.value);
    updateLiveCompileProblems();
    syncEditorVisuals();
    renderBottomPanel();
    renderStatusBar();
    const before = dom.textarea.value.slice(0, dom.textarea.selectionStart || 0);
    if (/[\p{L}_]{2,}$/u.test(before)) triggerAutocomplete();
    else hideAutocomplete();
  });
  dom.textarea.addEventListener("scroll", () => {
    dom.highlightPre.scrollTop = dom.textarea.scrollTop;
    dom.highlightPre.scrollLeft = dom.textarea.scrollLeft;
    dom.gutter.scrollTop = dom.textarea.scrollTop;
  });
  dom.textarea.addEventListener("click", () => { syncEditorVisuals(); hideAutocomplete(); });
  dom.textarea.addEventListener("blur", () => setTimeout(hideAutocomplete, 120));
  dom.textarea.addEventListener("keydown", (e) => {
    if (acOpen) {
      if (e.key === "ArrowDown") { e.preventDefault(); acIndex = (acIndex + 1) % acItems.length; return renderAutocomplete(); }
      if (e.key === "ArrowUp") { e.preventDefault(); acIndex = (acIndex - 1 + acItems.length) % acItems.length; return renderAutocomplete(); }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); return applyAutocomplete(acIndex); }
      if (e.key === "Escape") { e.preventDefault(); return hideAutocomplete(); }
    }
    if ((e.ctrlKey || e.metaKey) && e.code === "Space") {
      e.preventDefault();
      return triggerAutocomplete();
    }
    if (e.key === "Tab") {
      e.preventDefault();
      const s = dom.textarea.selectionStart;
      const en = dom.textarea.selectionEnd;
      dom.textarea.value = dom.textarea.value.slice(0, s) + "  " + dom.textarea.value.slice(en);
      dom.textarea.setSelectionRange(s + 2, s + 2);
      setActiveFileContent(dom.textarea.value);
      syncEditorVisuals();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      hooks.onRun?.();
    }
  });

  // Subscribe to IR & state updates from Simple Mode / AI
  subscribe("ir-meta-changed", () => syncProIde());
  subscribe("status", () => renderStatusBar());

  syncProIde({ fromSimpleCode: true });
}
