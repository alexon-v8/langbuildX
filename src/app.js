/**
 * langbuildX — Slim Blank-Slate Studio Boot Controller
 * Wires dynamic language bundles, Blank-Slate Launcher, trust banner,
 * Simple <-> Pro IDE switcher, themes, Command Palette, Engine Settings,
 * .lbx import/export, standalone HTML export, and Tauri v2 integration.
 */

import { createEmptySkeleton } from "./lang-host.js";
import { INSPIRATION_PROMPTS } from "./forge-agent.js";
import { handleOpenRouterCallbackFromUrl, exchangeOpenRouterCode } from "./ai-oauth.js";
import { resetCircuitBreaker } from "./ai-router.js";
import { STORAGE_KEY, loadWorkspaceState, exportLangpack, parseLangpack, exportStandaloneHTML } from "./storage.js";
import { isNative, openFile, listenOpenLangpack, listenOAuthCallback } from "./platform.js";
import {
  readWorkspaceMode,
  writeWorkspaceMode,
  readTheme,
  writeTheme,
  getState,
  emit,
  scheduleSave,
  cancelScheduledSave,
  setStatus,
  showToast,
  bindDialogBackdrop,
  mountToastContainer,
  bindResizeGutters,
} from "./state.js";
import { initLanguageGuide, renderLanguageGuide } from "./ui/language-guide.js";
import { initEditorPanel, updateEditorChrome, syncJsonAndTests, resetTestsPanel, getEditorValue, setEditorValue, getEditorEl, runAllTests } from "./ui/editor-panel.js";
import { initOutputPanel, runCurrentProgram, clearResults, renderErrorCard, syncBundleTrustBanner, syncResultTabs, stopActiveSession } from "./ui/output-panel.js";
import { initEngineDrawer, syncOpenRouterFromStorage } from "./ui/engine-drawer.js";
import { initAiPanel, setAiPanelOpen, toggleAiPanel, resetAiUiOnReset, openForgeWithPrompt, syncUndoBars } from "./ui/ai-panel.js";
import { createCommandPalette } from "./ui/command-palette.js";
import {
  initProIde,
  syncProIde,
  rebuildVfsFromBundle,
  openFileInProIde,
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

function applyWorkspaceView() {
  const hasBundle = Boolean(state.bundle);
  const isPro = hasBundle && state.workspaceMode === "pro";
  const launcher = $("blank-slate-launcher");
  const ws = $("workspace");
  const ide = $("pro-ide-shell");
  const mobTabs = document.querySelector(".mobile-tabs");
  const isNarrow = typeof window !== "undefined" && window.innerWidth <= 960;

  if (launcher) launcher.hidden = hasBundle;
  if (ws) ws.hidden = !hasBundle || isPro;
  if (ide) ide.hidden = !hasBundle || !isPro;
  if (mobTabs) mobTabs.hidden = !hasBundle || isPro || !isNarrow;

  for (const btn of document.querySelectorAll("[data-workspace-mode]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.workspaceMode === state.workspaceMode));
  }
}

function applyWorkspaceMode(mode, { persist = true } = {}) {
  state.workspaceMode = mode === "pro" ? "pro" : "simple";
  if (persist) writeWorkspaceMode(state.workspaceMode);
  applyWorkspaceView();
  if (!state.bundle) return;
  if (state.workspaceMode === "pro") {
    syncProIde({ fromSimpleCode: true });
  } else {
    renderLanguageGuide();
    updateEditorChrome();
  }
}

function loadBundle(bundle, { trusted = true, openInPro = false, save = false, code = null } = {}) {
  stopActiveSession();
  state.bundle = bundle;
  state.bundleTrusted = Boolean(trusted);
  state.errorLine = null;
  const entryFile = bundle?.manifest?.entryFile || `main.${bundle?.manifest?.fileExt || "txt"}`;
  const entryCode = code !== null ? code : (bundle?.files?.[entryFile] ?? "");
  if (bundle) {
    bundle.files = { ...(bundle.files || {}), [entryFile]: entryCode };
  }
  setEditorValue(entryCode);
  if ($("lang-name-input")) $("lang-name-input").value = bundle?.manifest?.name || "Untitled Language";

  clearResults();
  renderLanguageGuide();
  syncJsonAndTests();
  resetTestsPanel();
  syncBundleTrustBanner();
  syncResultTabs();
  updateEditorChrome();
  rebuildVfsFromBundle();
  emit("bundle-changed", bundle);

  if (openInPro) applyWorkspaceMode("pro");
  else applyWorkspaceView();

  if (save) scheduleSave();
  setStatus(trusted ? "Ready" : "Review .lbx pack", trusted ? "ready" : "warn");
}

function createAndOpenSkeleton() {
  const bundle = createEmptySkeleton();
  loadBundle(bundle, { trusted: true, openInPro: true, save: true });
  showToast("Created Empty Skeleton in Pro IDE.", "success");
}

function importLangpackText(jsonText, fileName = "language.lbx") {
  const parsed = parseLangpack(jsonText);
  if (!parsed.ok || !parsed.bundle) {
    if (!state.bundle) applyWorkspaceView();
    renderErrorCard({ title: `Couldn't open ${fileName}`, message: parsed.error || "Invalid .lbx bundle." });
    setStatus("Import failed", "error");
    return showToast(parsed.error || `Failed to import ${fileName}`, "error");
  }
  loadBundle(parsed.bundle, { trusted: false, openInPro: false, save: true });
  showToast(`Imported ${parsed.bundle.manifest?.name || fileName} — click Trust & Run before executing.`, "warn");
}

function clearWorkspaceToLauncher() {
  cancelScheduledSave();
  stopActiveSession();
  try { localStorage.removeItem(STORAGE_KEY); } catch {}
  state.bundle = null;
  state.bundleTrusted = true;
  state.errorLine = null;
  state.lastCompiled = null;
  state.lastOutput = [];
  state.lastCanvasCommands = [];
  state.lastViews = [];
  state.ai.undoSnapshot = null;
  setEditorValue("");
  if ($("lang-name-input")) $("lang-name-input").value = "";
  resetAiUiOnReset();
  rebuildVfsFromBundle();
  syncBundleTrustBanner();
  renderLanguageGuide();
  applyWorkspaceView();
  syncUndoBars();
  setStatus("Ready", "ready");
}

function cloneJson(value) {
  if (value === null || value === undefined) return value;
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
}

async function applyForgeResult(result) {
  if (!result?.bundle) {
    showToast("Forge result did not include a valid language bundle.", "error");
    return;
  }

  // Save exact previous workspace/VFS snapshot for 1-click Undo Last Forge.
  state.ai.undoSnapshot = {
    bundle: state.bundle ? cloneJson(state.bundle) : null,
    bundleTrusted: state.bundleTrusted,
    entryCode: state.bundle ? getEditorValue() : "",
    vfsFiles: state.vfs?.files ? cloneJson(state.vfs.files) : null,
    workspaceMode: state.workspaceMode,
    label: result.bundle.manifest?.name || "Forged Language",
  };

  const nextBundle = cloneJson(result.bundle);
  if (result.stagingVfs?.files) {
    const mergedFiles = { ...(nextBundle.files || {}) };
    for (const [p, entry] of Object.entries(result.stagingVfs.files)) {
      if (entry && typeof entry.content === "string") {
        mergedFiles[p] = entry.content;
      } else if (typeof entry === "string") {
        mergedFiles[p] = entry;
      }
    }
    nextBundle.files = mergedFiles;
  }

  const entryFile = nextBundle.manifest?.entryFile || `main.${nextBundle.manifest?.fileExt || "txt"}`;
  const entryCode = nextBundle.files?.[entryFile] ?? "";
  loadBundle(nextBundle, {
    trusted: true,
    openInPro: false,
    save: true,
    code: entryCode,
  });

  if (state.workspaceMode === "pro") {
    syncProIde({ fromSimpleCode: true });
  }
  syncUndoBars();
  showToast(`Applied ${nextBundle.manifest?.name || "forged language"} to workspace.`, "success");

  try {
    await runCurrentProgram();
  } catch (err) {
    console.warn("Auto-run after forge failed:", err);
  }
}

function undoLastForge() {
  const snap = state.ai.undoSnapshot;
  if (!snap) return;
  state.ai.undoSnapshot = null;

  if (!snap.bundle) {
    clearWorkspaceToLauncher();
    showToast("Undid last forge — restored blank-slate launcher.", "info");
    return;
  }

  const prevBundle = cloneJson(snap.bundle);
  if (snap.vfsFiles) {
    const restoredFiles = { ...(prevBundle.files || {}) };
    for (const [p, entry] of Object.entries(snap.vfsFiles)) {
      if (entry && typeof entry.content === "string") {
        restoredFiles[p] = entry.content;
      } else if (typeof entry === "string") {
        restoredFiles[p] = entry;
      }
    }
    prevBundle.files = restoredFiles;
  }

  loadBundle(prevBundle, {
    trusted: snap.bundleTrusted !== false,
    openInPro: snap.workspaceMode === "pro",
    save: true,
    code: snap.entryCode ?? null,
  });
  syncUndoBars();
  showToast("Undid last forge — previous workspace restored.", "info");
}

function handleExportResult(res, okStatus, okToast, fallbackErr) {
  if (res?.cancelled) return setStatus("Export cancelled", "ready");
  if (res?.saved) { setStatus(okStatus, "ok"); showToast(okToast, "success"); }
  else { setStatus("Export failed", "error"); showToast(res?.error || fallbackErr, "error"); }
}

async function triggerImportLbx() {
  if (!isNative) {
    const inp = $("import-langpack-input");
    if (inp) { inp.value = ""; inp.click(); }
    return;
  }
  try {
    const picked = await openFile({ name: "langbuildX Language Pack", extensions: ["lbx", "json"] });
    if (picked) importLangpackText(picked.content, picked.name || "language.lbx");
  } catch {
    setStatus("Import failed", "error");
    showToast("Unable to read the selected file.", "error");
  }
}

function setupSaveExportDropdown() {
  const wrap = $("save-export-wrap"), btn = $("save-export-btn"), menu = $("save-export-dropdown");
  if (!wrap || !btn || !menu) return;
  const setOpen = (open) => { menu.hidden = !open; btn.setAttribute("aria-expanded", String(open)); };
  btn.addEventListener("click", (e) => { e.stopPropagation(); setOpen(menu.hidden); });
  document.addEventListener("click", (e) => { if (!menu.hidden && !wrap.contains(e.target)) setOpen(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { setOpen(false); btn.focus(); } });

  $("export-langpack-btn")?.addEventListener("click", async () => {
    setOpen(false);
    if (!state.bundle) return showToast("No language bundle loaded to export.", "warn");
    handleExportResult(await exportLangpack(state.bundle), "Exported .lbx", "Language pack saved.", "Could not export language pack.");
  });
  $("import-langpack-btn")?.addEventListener("click", () => { setOpen(false); triggerImportLbx(); });
  $("import-langpack-input")?.addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) f.text().then((t) => importLangpackText(t, f.name), () => showToast(`Couldn't read ${f.name}`, "error"));
  });
  $("new-skeleton-btn")?.addEventListener("click", () => { setOpen(false); createAndOpenSkeleton(); });
  $("export-html-btn")?.addEventListener("click", async () => {
    setOpen(false);
    if (!state.bundle) return showToast("No language bundle loaded to export.", "warn");
    const entryFile = state.bundle.manifest?.entryFile || `main.${state.bundle.manifest?.fileExt || "txt"}`;
    handleExportResult(
      await exportStandaloneHTML({
        manifest: state.bundle.manifest,
        compilerCode: state.bundle.compilerCode,
        runtimeCode: state.bundle.runtimeCode,
        entryCode: getEditorValue(),
        files: { ...(state.bundle.files || {}), [entryFile]: getEditorValue() },
        title: state.bundle.manifest?.name || "langbuildX App",
      }),
      "Downloaded app",
      "Standalone HTML app saved.",
      "Could not export runnable HTML."
    );
  });
  $("reset-demo-btn")?.addEventListener("click", () => { setOpen(false); const d = $("reset-confirm-dialog"); if (d && !d.open) d.showModal(); });
}

const INSPIRATION_TITLES = [
  "Genetics / DNA",
  "2D Game Script",
  "Chemistry",
  "Digital Logic",
];

function setupBlankSlateLauncher() {
  const form = $("launcher-prompt-form");
  const input = $("launcher-prompt-input");
  const notice = $("launcher-forge-notice");
  const chipsContainer = $("launcher-inspiration-chips");

  if (chipsContainer) {
    chipsContainer.replaceChildren();
    INSPIRATION_PROMPTS.forEach((promptText, idx) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "launcher-inspiration-chip";
      const title = document.createElement("span");
      title.className = "launcher-inspiration-chip-title";
      title.textContent = INSPIRATION_TITLES[idx] || `Idea ${idx + 1}`;
      const desc = document.createElement("span");
      desc.className = "launcher-inspiration-chip-desc";
      desc.textContent = promptText;
      chip.append(title, desc);
      chip.addEventListener("click", () => {
        if (input) {
          input.value = promptText;
          input.focus();
        }
        if (notice) notice.hidden = true;
      });
      chipsContainer.appendChild(chip);
    });
  }

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input?.value.trim() || "";
    if (!text) {
      input?.focus();
      return;
    }
    if (notice) notice.hidden = true;
    await openForgeWithPrompt(text);
  });

  $("launcher-open-lbx-btn")?.addEventListener("click", triggerImportLbx);
  $("launcher-new-skeleton-btn")?.addEventListener("click", createAndOpenSkeleton);
  $("brand-home-btn")?.addEventListener("click", () => {
    if (!state.bundle) return;
    const d = $("reset-confirm-dialog");
    if (d && !d.open) d.showModal();
  });
}

function setupDragAndDrop() {
  const dropTarget = document.body, overlay = $("drop-zone-overlay");
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
  dropTarget.addEventListener("dragenter", (e) => { if (hasFiles(e)) { e.preventDefault(); depth += 1; if (overlay) overlay.hidden = false; } });
  dropTarget.addEventListener("dragover", (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
  dropTarget.addEventListener("dragleave", (e) => { if (hasFiles(e)) { depth = Math.max(0, depth - 1); if (depth === 0 && overlay) overlay.hidden = true; } });
  dropTarget.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; if (overlay) overlay.hidden = true;
    const f = e.dataTransfer.files?.[0];
    if (f) f.text().then((t) => importLangpackText(t, f.name), () => showToast(`Couldn't read ${f.name}`, "error"));
  });
}

function switchMobilePane(target) {
  const ws = $("workspace");
  if (ws) ws.dataset.activePane = target;
  for (const t of document.querySelectorAll(".mobile-tabs [role='tab']")) {
    t.setAttribute("aria-selected", String(t.dataset.pane === target));
  }
}

function init() {
  if (/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "")) {
    if ($("run-shortcut-hint")) $("run-shortcut-hint").textContent = "Cmd+Enter";
    if ($("ai-shortcut-hint")) $("ai-shortcut-hint").textContent = "Cmd+Shift+A";
  }

  mountToastContainer();
  setupBlankSlateLauncher();
  initEngineDrawer();
  initLanguageGuide({
    onOpenInProIde: (fileName) => { applyWorkspaceMode("pro"); openFileInProIde(fileName); },
  });
  initEditorPanel({ onRun: runCurrentProgram });
  initOutputPanel({
    onInspectInProIde: () => { applyWorkspaceMode("pro"); openFileInProIde("lang/compiler.js"); },
    onAfterRun: () => { if (state.workspaceMode === "pro") syncProIde({ fromSimpleCode: false }); },
  });
  initAiPanel({
    onSwitchMobileOutput: () => switchMobilePane("output"),
    onApplyForge: applyForgeResult,
    onUndoForge: undoLastForge,
  });
  setupSaveExportDropdown();
  setupDragAndDrop();
  bindResizeGutters();
  for (const tab of document.querySelectorAll(".mobile-tabs [role='tab']")) {
    tab.addEventListener("click", () => switchMobilePane(tab.dataset.pane));
  }

  applyTheme(readTheme());
  for (const btn of document.querySelectorAll("[data-theme-option]")) {
    btn.addEventListener("click", () => applyTheme(btn.dataset.themeOption));
  }
  for (const btn of document.querySelectorAll("[data-workspace-mode]")) {
    btn.addEventListener("click", () => applyWorkspaceMode(btn.dataset.workspaceMode));
  }

  const openEngineSettings = () => { const d = $("engine-drawer"); if (d && !d.open) d.showModal(); };
  const openAiPanel = () => { setAiPanelOpen(true); };
  const runAndSync = async () => { await runCurrentProgram(); if (state.workspaceMode === "pro") syncProIde({ fromSimpleCode: true }); };

  initProIde({
    onRun: runAndSync,
    onSwitchMode: (m) => applyWorkspaceMode(m),
    onOpenSettings: openEngineSettings,
    onOpenAi: openAiPanel,
    onBundleSynced: () => {
      if ($("lang-name-input")) $("lang-name-input").value = state.bundle?.manifest?.name || "Untitled Language";
      renderLanguageGuide();
      syncResultTabs();
    },
  });

  const palette = createCommandPalette({
    getCommands: () => [
      { category: "Bundle", label: "New Empty Skeleton in Pro IDE", run: createAndOpenSkeleton },
      { category: "Bundle", label: "Open Language Pack (.lbx)", run: triggerImportLbx },
      { category: "View", label: state.workspaceMode === "pro" ? "Switch to Simple Mode" : "Switch to Pro IDE Mode", shortcut: "Ctrl+Alt+P", run: () => applyWorkspaceMode(state.workspaceMode === "pro" ? "simple" : "pro") },
      { category: "Theme", label: "Soft Dark", run: () => applyTheme("soft-dark") },
      { category: "Theme", label: "VS Dark+", run: () => applyTheme("vs-dark-plus") },
      { category: "Theme", label: "High-Contrast Light", run: () => applyTheme("hc-light") },
      { category: "Run", label: "Run Code", shortcut: "Ctrl+Enter", run: runAndSync },
      { category: "Debug", label: "Start Debug", shortcut: "F5", run: () => { applyWorkspaceMode("pro"); startDebugSession(); } },
      { category: "Test", label: "Run All Tests", run: () => runAllTests() },
      { category: "Editor", label: "Toggle Split Editor", shortcut: "Ctrl+\\", run: () => { applyWorkspaceMode("pro"); toggleSplitEditor(); } },
      { category: "Editor", label: "Toggle Minimap", run: () => { applyWorkspaceMode("pro"); toggleMinimap(); } },
      { category: "View", label: "Toggle Bottom Panel", shortcut: "Ctrl+J", run: () => { applyWorkspaceMode("pro"); toggleBottomPanel(); } },
      { category: "File", label: "Create New File", run: () => { applyWorkspaceMode("pro"); createNewVfsFile(); } },
      { category: "Settings", label: "Open Engine Settings", run: openEngineSettings },
      { category: "Export", label: "Export Language Pack (.lbx)", run: () => $("export-langpack-btn")?.click() },
      { category: "Export", label: "Export Standalone App (.html)", run: () => $("export-html-btn")?.click() },
    ],
  });
  $("cmd-palette-btn")?.addEventListener("click", () => palette.open());

  const resetDialog = $("reset-confirm-dialog");
  $("reset-cancel-btn")?.addEventListener("click", () => resetDialog?.close());
  $("reset-confirm-btn")?.addEventListener("click", () => { resetDialog?.close(); clearWorkspaceToLauncher(); });
  bindDialogBackdrop(resetDialog);

  $("lang-name-input")?.addEventListener("input", (e) => {
    if (!state.bundle?.manifest) return;
    state.bundle.manifest.name = e.target.value.trim() || "Untitled Language";
    renderLanguageGuide();
    syncJsonAndTests();
    scheduleSave();
  });
  $("run-btn")?.addEventListener("click", runAndSync);
  $("clear-output-btn")?.addEventListener("click", () => { clearResults(); setStatus("Ready", "ready"); });

  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if ((mod && e.shiftKey && key === "p") || e.key === "F1") { e.preventDefault(); palette.toggle(); }
    else if (mod && e.altKey && key === "p") { e.preventDefault(); applyWorkspaceMode(state.workspaceMode === "pro" ? "simple" : "pro"); }
    else if (state.workspaceMode === "pro" && mod && e.key === "\\") { e.preventDefault(); toggleSplitEditor(); }
    else if (state.workspaceMode === "pro" && mod && key === "j") { e.preventDefault(); toggleBottomPanel(); }
    else if (state.workspaceMode === "pro" && mod && (key === "f" || key === "h")) { e.preventDefault(); toggleFindBar(key === "h"); }
    else if (state.workspaceMode === "pro" && e.key === "F5" && e.shiftKey) { e.preventDefault(); debugStop(); }
    else if (state.workspaceMode === "pro" && e.key === "F5") { e.preventDefault(); state.debugSession ? debugContinue() : startDebugSession(); }
    else if (state.workspaceMode === "pro" && e.key === "F10") { e.preventDefault(); debugStepForward(); }
    else if (state.workspaceMode === "pro" && e.key === "F9") { e.preventDefault(); debugStepBack(); }
    else if (mod && e.key === "Enter" && document.activeElement !== getEditorEl() && document.activeElement !== $("ai-prompt-input")) { e.preventDefault(); runAndSync(); }
    else if (mod && e.shiftKey && key === "a") { e.preventDefault(); toggleAiPanel(); }
    else if (e.key === "Escape" && !document.querySelector("dialog[open]") && state.ai.open) { e.preventDefault(); setAiPanelOpen(false); }
  });
  window.addEventListener("resize", applyWorkspaceView);
  const handleNetworkChange = () => {
    const online = typeof navigator !== "undefined" ? navigator.onLine !== false : true;
    state.isOnline = online;
    emit("network-changed", online);
  };
  window.addEventListener("online", handleNetworkChange);
  window.addEventListener("offline", handleNetworkChange);
  listenOpenLangpack((file) => { if (file?.content) importLangpackText(file.content, file.name || "opened.lbx"); });
  listenOAuthCallback(async (payload) => {
    try {
      const rawUrl = typeof payload === "string" ? payload : payload?.url || "";
      const directCode = typeof payload === "object" && payload?.code ? String(payload.code) : "";
      let code = directCode;
      if (!code && rawUrl) {
        try {
          code = new URL(rawUrl).searchParams.get("code") || "";
        } catch {}
      }
      if (!code) return;
      const res = await exchangeOpenRouterCode({ code, remember: false });
      if (res?.ok && res?.apiKey) {
        resetCircuitBreaker("openrouter");
        syncOpenRouterFromStorage();
        showToast("Connected OpenRouter Free!", "success");
      } else if (res?.error) {
        showToast(res.error, "error");
      }
    } catch (err) {
      showToast(err?.message || "OpenRouter sign-in callback failed.", "error");
    }
  });

  if (typeof window !== "undefined" && /[?&]code=/.test(window.location?.search || "")) {
    handleOpenRouterCallbackFromUrl()
      .then((res) => {
        if (res?.ok && res?.apiKey) {
          resetCircuitBreaker("openrouter");
          syncOpenRouterFromStorage();
          showToast("Connected OpenRouter Free!", "success");
        } else if (res?.error) {
          showToast(res.error, "error");
        }
      })
      .catch((err) => {
        showToast(err?.message || "Could not complete OpenRouter sign-in.", "error");
      });
  }

  const saved = loadWorkspaceState();
  const isNarrow = typeof window !== "undefined" && window.innerWidth <= 960;
  state.workspaceMode = isNarrow ? "simple" : (readWorkspaceMode() || "simple");

  if (saved?.bundle) {
    loadBundle(saved.bundle, { trusted: saved.trusted !== false, code: saved.code ?? null, save: false });
    setStatus("Restored saved bundle", "ready");
  } else {
    applyWorkspaceView();
  }
}

init();
