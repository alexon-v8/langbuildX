/**
 * langbuildX — Slim Studio Boot Controller
 * Wires state, toast renderer, welcome/reset dialogs, top bar, Save/Export,
 * drag-and-drop / native file-open import, resize gutters, mobile tabs,
 * keyboard shortcuts, and all 5 UI panel modules.
 */

import { PRESETS, BLANK_IR, cloneIR } from "./ir-schema.js";
import { compile } from "./compiler.js";
import { STORAGE_KEY, loadWorkspaceState, exportLangpack, parseLangpack, exportStandaloneHTML } from "./storage.js";
import { isNative, openFile, listenOpenLangpack } from "./platform.js";
import {
  STORAGE_HIDE_WELCOME,
  readWorkspaceMode,
  writeWorkspaceMode,
  readTheme,
  writeTheme,
  getState,
  el,
  scheduleSave,
  cancelScheduledSave,
  setStatus,
  showToast,
  bindDialogBackdrop,
  mountToastContainer,
  bindResizeGutters,
} from "./state.js";
import { initRulesPanel, renderRulesPanel } from "./ui/rules-panel.js";
import { initEditorPanel, updateEditorChrome, syncJsonAndTests, resetTestsPanel, getEditorValue, setEditorValue, getEditorEl, runAllTests } from "./ui/editor-panel.js";
import { initOutputPanel, runCurrentProgram, clearResults, renderErrorCard, setResultMode, syncResultTabs, evaluateJsMacroTrust } from "./ui/output-panel.js";
import { initEngineDrawer } from "./ui/engine-drawer.js";
import { initAiPanel, setAiPanelOpen, toggleAiPanel, resetAiUiOnReset } from "./ui/ai-panel.js";
import { createCommandPalette } from "./ui/command-palette.js";
import {
  initProIde,
  syncProIde,
  startDebugSession,
  debugStepForward,
  debugStepBack,
  debugContinue,
  debugStop,
  toggleSplitEditor,
  toggleMinimap,
  toggleBottomPanel,
  toggleFindBar,
  createNewVfsFile,
} from "./ui/pro-ide.js";

const $ = (id) => document.getElementById(id);
const state = getState();
const PRIMARY_TAB = { "quest-script": "story", "flow-data": "data", "beat-lang": "audio", "smarthome-rules": "rules", "mini-game-script": "both" };
const tagFor = (m) => { const bs = m.syntax?.blockStyle || m.blockStyle; return bs === "end_keyword" ? `end: ${m.syntax?.endKeyword || m.endKeyword || "end"}` : bs === "braces" ? "braces { }" : bs === "section_headers" ? "[sections]" : "indent"; };
const readHideWelcome = () => { try { return localStorage.getItem(STORAGE_HIDE_WELCOME) === "1"; } catch { return false; } };
const writeHideWelcome = (flag) => { try { flag ? localStorage.setItem(STORAGE_HIDE_WELCOME, "1") : localStorage.removeItem(STORAGE_HIDE_WELCOME); } catch {} };

function applyTheme(theme) {
  const safe = writeTheme(theme);
  state.theme = safe;
  document.documentElement.dataset.theme = safe;
  for (const btn of document.querySelectorAll("[data-theme-option]")) {
    btn.setAttribute("aria-checked", String(btn.dataset.themeOption === safe));
  }
  const metaScheme = document.querySelector('meta[name="color-scheme"]');
  if (metaScheme) metaScheme.content = safe === "hc-light" ? "light" : "dark";
}

function applyWorkspaceMode(mode, { persist = true } = {}) {
  const next = mode === "pro" ? "pro" : "simple";
  state.workspaceMode = next;
  if (persist) writeWorkspaceMode(next);

  const ws = $("workspace");
  const ide = $("pro-ide-shell");
  const mobTabs = document.querySelector(".mobile-tabs");
  const isPro = next === "pro";

  if (ws) ws.hidden = isPro;
  if (ide) ide.hidden = !isPro;
  if (mobTabs) mobTabs.style.display = isPro ? "none" : "";

  for (const btn of document.querySelectorAll("[data-workspace-mode]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.workspaceMode === next));
  }

  if (isPro) {
    syncProIde({ fromSimpleCode: true });
  } else {
    renderRulesPanel();
    updateEditorChrome();
  }
}

function syncHeaderAndViews({ run = false, resetTests = true, clear = false, resultMode = null } = {}) {
  $("preset-select").value = state.presetId;
  $("lang-name-input").value = state.activeIR.meta?.name || "Untitled Language";
  renderRulesPanel();
  if (clear) clearResults();
  syncResultTabs(state.activeIR, state.lastArtifacts);
  updateEditorChrome();
  if (resetTests) resetTestsPanel();
  if (resultMode) setResultMode(resultMode);
  syncProIde({ fromSimpleCode: true });
  if (run) runCurrentProgram();
}

function loadLanguage({ presetId = "scratch", ir, code = "", autoRun = false, save = false, resultMode = null }) {
  state.presetId = presetId;
  state.activeIR = cloneIR(ir);
  state.errorLine = null;
  state.macroFormOpen = false;
  setEditorValue(code);
  const jsRules = evaluateJsMacroTrust(state.activeIR);
  syncHeaderAndViews({ run: autoRun && jsRules.length === 0, clear: true, resultMode });
  if (!autoRun) setStatus(jsRules.length ? "Review JS macros" : "Ready", jsRules.length ? "warn" : "ready");
  if (save) scheduleSave();
  return jsRules;
}

const loadPreset = (id, opts = {}) => PRESETS[id] && loadLanguage({
  presetId: id, ir: PRESETS[id].ir, code: PRESETS[id].ir.starterCode || "",
  resultMode: PRIMARY_TAB[id] || "output", ...opts,
});
const loadScratchIR = (opts = {}) => loadLanguage({ presetId: "scratch", ir: BLANK_IR, code: BLANK_IR.starterCode || "", ...opts });

function importLangpackText(jsonText, fileName = "file") {
  const parsed = parseLangpack(jsonText);
  if (!parsed.ok) {
    renderErrorCard({ title: `Couldn't import ${fileName}`, message: parsed.error || "Invalid .langpack.json or .lbx file.", suggestion: "Make sure you're importing a file exported from langbuildX." });
    setStatus("Import failed", "error");
    return showToast(`Failed to import ${fileName}`, "error");
  }
  const jsRules = loadLanguage({ presetId: "scratch", ir: parsed.ir, code: parsed.sampleCode || parsed.ir.starterCode || "", save: true });
  if (jsRules.length) showToast(`Imported ${state.activeIR.meta.name} — review JS macros before running.`, "warn");
  else { setStatus(`Imported ${state.activeIR.meta.name}`, "ok"); showToast(`Imported ${state.activeIR.meta.name}`, "success"); }
}

function handleExportResult(res, okStatus, okToast, fallbackErr) {
  if (res?.cancelled) return setStatus("Export cancelled", "ready");
  if (res?.saved) { setStatus(okStatus, "ok"); showToast(okToast, "success"); }
  else { setStatus("Export failed", "error"); showToast(res?.error || fallbackErr, "error"); }
}

function setupWelcomeDialog() {
  const dialog = $("welcome-dialog");
  const cards = $("welcome-cards");
  cards.innerHTML = "";
  for (const preset of Object.values(PRESETS)) {
    const card = el("button", "welcome-card");
    card.type = "button";
    const top = el("div", "welcome-card-top");
    const badges = el("div", "welcome-card-badges");
    if (preset.ir.meta.paradigm && preset.ir.meta.paradigm !== "procedural") {
      badges.appendChild(el("span", "welcome-card-paradigm", preset.ir.meta.paradigm));
    }
    badges.appendChild(el("span", "welcome-card-tag", tagFor(preset.ir.meta)));
    top.append(el("span", "welcome-card-title", preset.label), badges);
    card.append(top, el("p", "welcome-card-desc", preset.tagline), el("pre", "welcome-snippet", preset.preview.join("\n")));
    card.addEventListener("click", () => { loadPreset(preset.id, { autoRun: true, save: true }); dialog.close(); });
    cards.appendChild(card);
  }
  const cb = $("dont-show-again");
  cb.checked = readHideWelcome();
  cb.addEventListener("change", () => writeHideWelcome(cb.checked));
  $("welcome-close-btn").addEventListener("click", () => dialog.close());
  $("start-scratch-btn").addEventListener("click", () => { loadScratchIR({ save: true }); dialog.close(); });
  $("brand-home-btn").addEventListener("click", () => { cb.checked = readHideWelcome(); if (!dialog.open) dialog.showModal(); });
  bindDialogBackdrop(dialog);
  dialog.addEventListener("close", () => { dialog.returnValue = ""; });
}

function setupSaveExportDropdown() {
  const wrap = $("save-export-wrap"), btn = $("save-export-btn"), menu = $("save-export-dropdown");
  const isOpen = () => !menu.hidden;
  const setOpen = (open, focusFirst = false) => {
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    if (open && focusFirst) menu.querySelector("[role='menuitem']")?.focus();
  };
  btn.addEventListener("click", (e) => { e.stopPropagation(); setOpen(!isOpen()); });
  btn.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true, true); } });
  menu.addEventListener("keydown", (e) => {
    const items = Array.from(menu.querySelectorAll("[role='menuitem']"));
    const idx = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); btn.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(idx + 1) % items.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(idx - 1 + items.length) % items.length]?.focus(); }
  });
  document.addEventListener("click", (e) => { if (isOpen() && !wrap.contains(e.target)) setOpen(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen()) { setOpen(false); btn.focus(); } });

  $("export-langpack-btn").addEventListener("click", async () => {
    setOpen(false);
    handleExportResult(await exportLangpack(state.activeIR, getEditorValue()), "Exported language pack", "Language pack saved.", "Could not export language pack.");
  });
  $("import-langpack-btn").addEventListener("click", async () => {
    setOpen(false);
    if (!isNative) { const inp = $("import-langpack-input"); inp.value = ""; return inp.click(); }
    try {
      const picked = await openFile({ name: "langbuildX Language Pack", extensions: ["lbx", "json"] });
      if (picked) importLangpackText(picked.content, picked.name || "language.lbx");
    } catch { setStatus("Import failed", "error"); showToast("Unable to read the selected file.", "error"); }
  });
  $("import-langpack-input").addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) f.text().then((t) => importLangpackText(t, f.name), () => showToast(`Couldn't read ${f.name}`, "error"));
  });
  $("export-html-btn").addEventListener("click", async () => {
    setOpen(false);
    const compiled = compile(getEditorValue(), state.activeIR);
    if (!compiled.ok) {
      state.errorLine = compiled.error.line;
      updateEditorChrome();
      renderErrorCard({ title: `Fix line ${compiled.error.line} before exporting`, message: compiled.error.message, suggestion: compiled.error.suggestion });
      return setStatus(`Check line ${compiled.error.line}`, "error");
    }
    handleExportResult(await exportStandaloneHTML({ ir: state.activeIR, code: getEditorValue(), compiledJs: compiled.code, artifacts: state.lastArtifacts }), "Downloaded runnable app", "Runnable HTML app saved.", "Could not export runnable HTML.");
  });
  $("reset-demo-btn")?.addEventListener("click", () => { setOpen(false); const d = $("reset-confirm-dialog"); if (d && !d.open) d.showModal(); });
}

function setupDragAndDrop() {
  const ws = $("workspace"), overlay = $("drop-zone-overlay");
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
  ws.addEventListener("dragenter", (e) => { if (hasFiles(e)) { e.preventDefault(); depth += 1; overlay.hidden = false; } });
  ws.addEventListener("dragover", (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
  ws.addEventListener("dragleave", (e) => { if (hasFiles(e)) { depth = Math.max(0, depth - 1); if (depth === 0) overlay.hidden = true; } });
  ws.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; overlay.hidden = true;
    const f = e.dataTransfer.files?.[0];
    if (f) f.text().then((t) => importLangpackText(t, f.name), () => showToast(`Couldn't read ${f.name}`, "error"));
  });
}

function switchMobilePane(target) {
  $("workspace").dataset.activePane = target;
  for (const t of document.querySelectorAll(".mobile-tabs [role='tab']")) t.setAttribute("aria-selected", String(t.dataset.pane === target));
}

function init() {
  if (/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "")) {
    $("run-shortcut-hint").textContent = "Cmd+Enter";
    if ($("ai-shortcut-hint")) $("ai-shortcut-hint").textContent = "Cmd+Shift+A";
    if ($("ai-architect-btn")) $("ai-architect-btn").title = "Toggle AI Architect (Cmd+Shift+A)";
  }
  const select = $("preset-select");
  for (const p of Object.values(PRESETS)) select.appendChild(Object.assign(document.createElement("option"), { value: p.id, textContent: p.label }));
  select.appendChild(Object.assign(document.createElement("option"), { value: "scratch", textContent: "Scratch (Custom)" }));

  mountToastContainer();
  setupWelcomeDialog();
  initEngineDrawer();
  initRulesPanel();
  initEditorPanel({ onRun: runCurrentProgram });
  initOutputPanel({ onStripJsMacros: () => renderRulesPanel() });
  initAiPanel({ onAfterApply: () => syncHeaderAndViews(), onAfterUndo: () => syncHeaderAndViews(), onRun: runCurrentProgram, onSwitchMobileOutput: () => switchMobilePane("output") });
  setupSaveExportDropdown();
  setupDragAndDrop();
  bindResizeGutters();
  for (const tab of document.querySelectorAll(".mobile-tabs [role='tab']")) tab.addEventListener("click", () => switchMobilePane(tab.dataset.pane));

  // Phase 9: Theme selector (Engine Settings) & Mode Switcher (Top Bar)
  applyTheme(readTheme());
  for (const btn of document.querySelectorAll("[data-theme-option]")) {
    btn.addEventListener("click", () => applyTheme(btn.dataset.themeOption));
  }
  for (const btn of document.querySelectorAll("[data-workspace-mode]")) {
    btn.addEventListener("click", () => applyWorkspaceMode(btn.dataset.workspaceMode));
  }

  const openEngineSettings = () => {
    const d = $("engine-drawer");
    if (d && !d.open) d.showModal();
  };
  const openAiArchitect = () => {
    if (state.workspaceMode === "pro") applyWorkspaceMode("simple", { persist: false });
    setAiPanelOpen(true);
  };
  const runAndSync = async () => {
    await runCurrentProgram();
    if (state.workspaceMode === "pro") syncProIde({ fromSimpleCode: true });
  };

  initProIde({
    onRun: runAndSync,
    onSwitchMode: (m) => applyWorkspaceMode(m),
    onOpenSettings: openEngineSettings,
    onOpenAi: openAiArchitect,
    onIrSynced: () => {
      $("lang-name-input").value = state.activeIR.meta?.name || "Untitled Language";
      renderRulesPanel();
      syncResultTabs(state.activeIR, state.lastArtifacts);
    },
  });

  const palette = createCommandPalette({
    getCommands: () => {
      const cmds = [
        { category: "View", label: state.workspaceMode === "pro" ? "Switch to Simple Mode" : "Switch to Pro IDE Mode", shortcut: "Ctrl+Alt+P", run: () => applyWorkspaceMode(state.workspaceMode === "pro" ? "simple" : "pro") },
        { category: "Theme", label: "Soft Dark", run: () => applyTheme("soft-dark") },
        { category: "Theme", label: "VS Dark+", run: () => applyTheme("vs-dark-plus") },
        { category: "Theme", label: "High-Contrast Light", run: () => applyTheme("hc-light") },
        { category: "Run", label: "Run Code", shortcut: "Ctrl+Enter", run: runAndSync },
        { category: "Debug", label: "Start Debug", shortcut: "F5", run: () => { if (state.workspaceMode !== "pro") applyWorkspaceMode("pro"); startDebugSession(); } },
        { category: "Test", label: "Run All Tests", run: () => runAllTests() },
        { category: "Editor", label: "Toggle Split Editor", shortcut: "Ctrl+\\", run: () => { if (state.workspaceMode !== "pro") applyWorkspaceMode("pro"); toggleSplitEditor(); } },
        { category: "Editor", label: "Toggle Minimap", run: () => { if (state.workspaceMode !== "pro") applyWorkspaceMode("pro"); toggleMinimap(); } },
        { category: "View", label: "Toggle Bottom Panel", shortcut: "Ctrl+J", run: () => { if (state.workspaceMode !== "pro") applyWorkspaceMode("pro"); toggleBottomPanel(); } },
        { category: "AI", label: "Open AI Architect", shortcut: "Ctrl+Shift+A", run: openAiArchitect },
        { category: "Settings", label: "Open Engine Settings", run: openEngineSettings },
        { category: "File", label: "Create New File", run: () => { if (state.workspaceMode !== "pro") applyWorkspaceMode("pro"); createNewVfsFile(); } },
        { category: "Export", label: "Export Language Pack (.lbx)", run: () => $("export-langpack-btn")?.click() },
        { category: "Export", label: "Export Standalone App (.html)", run: () => $("export-html-btn")?.click() },
      ];
      for (const p of Object.values(PRESETS)) {
        cmds.push({ category: "Preset", label: p.label, description: p.tagline, run: () => loadPreset(p.id, { autoRun: true, save: true }) });
      }
      return cmds;
    },
  });
  $("cmd-palette-btn")?.addEventListener("click", () => palette.open());

  const resetDialog = $("reset-confirm-dialog");
  $("reset-cancel-btn")?.addEventListener("click", () => resetDialog?.close());
  $("reset-confirm-btn")?.addEventListener("click", () => {
    cancelScheduledSave();
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
    resetAiUiOnReset(); resetDialog?.close();
    loadPreset("english-like", { autoRun: true, save: false });
    setStatus("Reset to defaults", "ready");
    showToast("Workspace reset to English-Like defaults.", "info");
  });
  bindDialogBackdrop(resetDialog);

  select.addEventListener("change", () => (select.value === "scratch" ? loadScratchIR({ save: true }) : loadPreset(select.value, { autoRun: true, save: true })));
  $("lang-name-input").addEventListener("input", (e) => { state.activeIR.meta.name = e.target.value.trim() || "Untitled Language"; syncJsonAndTests(); scheduleSave(); });
  $("run-btn").addEventListener("click", runAndSync);
  $("clear-output-btn").addEventListener("click", () => { clearResults(); setStatus("Ready", "ready"); });

  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if ((mod && e.shiftKey && key === "p") || e.key === "F1") {
      e.preventDefault();
      palette.toggle();
    } else if (mod && e.altKey && key === "p") {
      e.preventDefault();
      applyWorkspaceMode(state.workspaceMode === "pro" ? "simple" : "pro");
    } else if (state.workspaceMode === "pro" && mod && e.key === "\\") {
      e.preventDefault();
      toggleSplitEditor();
    } else if (state.workspaceMode === "pro" && mod && key === "j") {
      e.preventDefault();
      toggleBottomPanel();
    } else if (state.workspaceMode === "pro" && mod && (key === "f" || key === "h")) {
      e.preventDefault();
      toggleFindBar(key === "h");
    } else if (state.workspaceMode === "pro" && e.key === "F5" && e.shiftKey) {
      e.preventDefault();
      debugStop();
    } else if (state.workspaceMode === "pro" && e.key === "F5") {
      e.preventDefault();
      state.debugSession ? debugContinue() : startDebugSession();
    } else if (state.workspaceMode === "pro" && e.key === "F10") {
      e.preventDefault();
      debugStepForward();
    } else if (state.workspaceMode === "pro" && e.key === "F9") {
      e.preventDefault();
      debugStepBack();
    } else if (mod && e.key === "Enter" && document.activeElement !== getEditorEl() && document.activeElement !== $("ai-prompt-input")) {
      e.preventDefault();
      runAndSync();
    } else if (mod && e.shiftKey && key === "a") {
      e.preventDefault();
      toggleAiPanel();
    } else if (e.key === "Escape" && !document.querySelector("dialog[open]") && $("save-export-dropdown").hidden && state.ai.open) {
      e.preventDefault();
      setAiPanelOpen(false);
      $("ai-architect-btn")?.focus();
    }
  });
  listenOpenLangpack((file) => { if (file?.content) importLangpackText(file.content, file.name || "opened.lbx"); });

  const saved = loadWorkspaceState();
  if (saved?.activeIR) {
    const pid = PRESETS[saved.presetId] ? saved.presetId : "scratch";
    loadLanguage({ presetId: pid, ir: saved.activeIR, code: saved.code ?? saved.activeIR.starterCode ?? "", resultMode: PRIMARY_TAB[pid] || "output" });
    setStatus("Restored saved work", "ready");
  } else {
    loadPreset("english-like", { autoRun: false, save: false });
    if (!readHideWelcome()) $("welcome-dialog").showModal();
  }

  // Restore workspace mode (narrow mobile viewports <= 960px default to Simple Mode)
  const storedMode = readWorkspaceMode();
  const isNarrow = typeof window !== "undefined" && window.innerWidth <= 960;
  applyWorkspaceMode(isNarrow ? "simple" : (storedMode || "simple"), { persist: false });
}

init();
