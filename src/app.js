/**
 * langbuildX — Phase 1 Boot Controller
 * Connects the UI shell, presets, dynamic compiler, sandboxed runner,
 * welcome dialog, inspector strip, Auto-Tests, and resizable panes.
 */

import { PRESETS, BLANK_IR, cloneIR, validateIR } from "./ir-schema.js";
import { compile } from "./compiler.js";
import { runInSandbox, renderCanvasCommands } from "./sandbox.js";

const STORAGE_HIDE_WELCOME = "langbuildx_hide_welcome";

const state = {
  presetId: "english-like",
  activeIR: cloneIR(PRESETS["english-like"].ir),
  errorLine: null,
  activeLine: 1,
  hasRun: false,
  lastCompiled: null,
  leftPct: 30,
  rightPct: 30,
};

// DOM references
const dom = {
  welcomeDialog: document.getElementById("welcome-dialog"),
  welcomeCards: document.getElementById("welcome-cards"),
  welcomeCloseBtn: document.getElementById("welcome-close-btn"),
  startScratchBtn: document.getElementById("start-scratch-btn"),
  dontShowAgain: document.getElementById("dont-show-again"),
  brandHomeBtn: document.getElementById("brand-home-btn"),

  langNameInput: document.getElementById("lang-name-input"),
  presetSelect: document.getElementById("preset-select"),
  runBtn: document.getElementById("run-btn"),
  runShortcutHint: document.getElementById("run-shortcut-hint"),
  clearOutputBtn: document.getElementById("clear-output-btn"),
  statusPill: document.getElementById("status-pill"),

  workspace: document.getElementById("workspace"),
  mobileTabs: Array.from(document.querySelectorAll(".mobile-tabs [role='tab']")),
  gutterLeft: document.getElementById("gutter-left"),
  gutterRight: document.getElementById("gutter-right"),

  blockStyleBadge: document.getElementById("block-style-badge"),
  rulesMetaCard: document.getElementById("rules-meta-card"),
  operatorsGrid: document.getElementById("operators-grid"),
  rulesList: document.getElementById("rules-list"),

  editor: document.getElementById("code-editor"),
  editorGutter: document.getElementById("editor-gutter"),
  editorHighlightLayer: document.getElementById("editor-highlight-layer"),

  bottomStrip: document.getElementById("bottom-strip"),
  toggleStripBtn: document.getElementById("toggle-strip-btn"),
  stripTabs: Array.from(document.querySelectorAll(".strip-tab")),
  stripPanels: {
    js: document.getElementById("panel-js"),
    json: document.getElementById("panel-json"),
    tests: document.getElementById("panel-tests"),
  },
  generatedJsView: document.getElementById("generated-js-view"),
  languageJsonView: document.getElementById("language-json-view"),
  runTestsBtn: document.getElementById("run-tests-btn"),
  testsSummary: document.getElementById("tests-summary"),
  testsResults: document.getElementById("tests-results"),

  resultBody: document.getElementById("result-body"),
  resultModeBtns: Array.from(document.querySelectorAll("[data-result-mode]")),
  errorCardContainer: document.getElementById("error-card-container"),
  outputLines: document.getElementById("output-lines"),
  canvas: document.getElementById("studio-canvas"),
};

// Safe helper for text-only element creation
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setStatus(label, mode = "ready") {
  dom.statusPill.textContent = label;
  dom.statusPill.dataset.state = mode;
}

function readHideWelcome() {
  try {
    return window.localStorage.getItem(STORAGE_HIDE_WELCOME) === "1";
  } catch {
    return false;
  }
}

function writeHideWelcome(flag) {
  try {
    if (flag) {
      window.localStorage.setItem(STORAGE_HIDE_WELCOME, "1");
    } else {
      window.localStorage.removeItem(STORAGE_HIDE_WELCOME);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

// ==================== Welcome Dialog ====================
function setupWelcomeDialog() {
  // Populate 3 starter preset cards
  dom.welcomeCards.innerHTML = "";
  for (const preset of Object.values(PRESETS)) {
    const card = el("button", "welcome-card");
    card.type = "button";

    const top = el("div", "welcome-card-top");
    top.appendChild(el("span", "welcome-card-title", preset.label));
    const badge = preset.ir.meta.blockStyle === "end_keyword"
      ? `end: ${preset.ir.meta.endKeyword}`
      : "indent";
    top.appendChild(el("span", "welcome-card-tag", badge));

    const desc = el("p", "welcome-card-desc", preset.tagline);
    const snippet = el("pre", "welcome-snippet", preset.preview.join("\n"));

    card.append(top, desc, snippet);
    card.addEventListener("click", () => {
      loadPreset(preset.id, { autoRun: true });
      dom.welcomeDialog.close();
    });
    dom.welcomeCards.appendChild(card);
  }

  dom.dontShowAgain.checked = readHideWelcome();
  dom.dontShowAgain.addEventListener("change", () => {
    writeHideWelcome(dom.dontShowAgain.checked);
  });

  dom.welcomeCloseBtn.addEventListener("click", () => {
    dom.welcomeDialog.close();
  });

  dom.startScratchBtn.addEventListener("click", () => {
    loadScratchIR();
    dom.welcomeDialog.close();
  });

  dom.brandHomeBtn.addEventListener("click", () => {
    dom.dontShowAgain.checked = readHideWelcome();
    if (!dom.welcomeDialog.open) {
      dom.welcomeDialog.showModal();
    }
  });

  // Fallback for browsers without <dialog closedby="any">
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dom.welcomeDialog.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutside(e, dom.welcomeDialog);
    });
    dom.welcomeDialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e, dom.welcomeDialog)) {
        dom.welcomeDialog.close();
      }
    });
  }

  dom.welcomeDialog.addEventListener("close", () => {
    dom.welcomeDialog.returnValue = "";
  });
}

// ==================== Presets & IR Rendering ====================
function populatePresetSelect() {
  dom.presetSelect.innerHTML = "";
  for (const preset of Object.values(PRESETS)) {
    const opt = document.createElement("option");
    opt.value = preset.id;
    opt.textContent = preset.label;
    dom.presetSelect.appendChild(opt);
  }
  const scratchOpt = document.createElement("option");
  scratchOpt.value = "scratch";
  scratchOpt.textContent = "Scratch (Custom)";
  dom.presetSelect.appendChild(scratchOpt);
}

function renderRulesPanel() {
  const ir = state.activeIR;
  const blockStyle = ir.meta.blockStyle || "indent";
  dom.blockStyleBadge.textContent =
    blockStyle === "end_keyword" ? `end: ${ir.meta.endKeyword}` : "indent";

  // Metadata card
  dom.rulesMetaCard.innerHTML = "";
  const items = [
    ["Language", ir.meta.name || "Untitled"],
    ["Version", ir.meta.version || "1.0.0"],
    ["Comment", ir.meta.commentPrefix || "(none)"],
    ["Case", ir.meta.caseSensitive ? "Sensitive" : "Insensitive"],
  ];
  for (const [label, value] of items) {
    const box = el("div");
    box.appendChild(el("span", "meta-item-label", label));
    box.appendChild(el("span", "meta-item-val", value));
    dom.rulesMetaCard.appendChild(box);
  }

  // Operators
  dom.operatorsGrid.innerHTML = "";
  for (const [sym, word] of Object.entries(ir.operators || {})) {
    const chip = el("span", "op-chip");
    chip.appendChild(el("span", "op-chip-sym", sym));
    chip.appendChild(el("span", "op-chip-word", word));
    dom.operatorsGrid.appendChild(chip);
  }

  // Statement Rules
  dom.rulesList.innerHTML = "";
  for (const rule of ir.rules || []) {
    const card = el("div", "rule-card");
    const head = el("div", "rule-card-head");
    head.appendChild(el("span", "rule-pattern", rule.pattern));
    head.appendChild(el("span", "rule-action-pill", rule.action));
    card.appendChild(head);
    if (rule.description) {
      card.appendChild(el("p", "rule-desc", rule.description));
    }
    if (rule.example) {
      card.appendChild(el("p", "rule-example", rule.example));
    }
    dom.rulesList.appendChild(card);
  }

  // Live Language JSON view
  dom.languageJsonView.textContent = JSON.stringify(ir, null, 2);
}

function loadPreset(presetId, { autoRun = false } = {}) {
  const preset = PRESETS[presetId];
  if (!preset) return;

  state.presetId = presetId;
  state.activeIR = cloneIR(preset.ir);
  state.errorLine = null;
  dom.presetSelect.value = presetId;
  dom.langNameInput.value = state.activeIR.meta.name;
  dom.editor.value = state.activeIR.starterCode || "";

  renderRulesPanel();
  clearResults();
  updateEditorChrome();
  resetTestsPanel();

  // Helpful default view: Mini Game-Script shines in Both mode
  setResultMode(presetId === "mini-game-script" ? "both" : "output");
  if (presetId === "mini-game-script") {
    setResultMode("both");
  }

  if (autoRun) {
    runCurrentProgram();
  } else {
    setStatus("Ready", "ready");
  }
}

function loadScratchIR() {
  state.presetId = "scratch";
  state.activeIR = cloneIR(BLANK_IR);
  state.errorLine = null;
  dom.presetSelect.value = "scratch";
  dom.langNameInput.value = state.activeIR.meta.name;
  dom.editor.value = state.activeIR.starterCode || "";

  renderRulesPanel();
  clearResults();
  updateEditorChrome();
  resetTestsPanel();
  setStatus("Ready", "ready");
}

// ==================== Editor Chrome (Line Numbers + Highlights) ====================
function getActiveLineNumber() {
  const pos = dom.editor.selectionStart || 0;
  return dom.editor.value.slice(0, pos).split("\n").length;
}

function updateEditorChrome() {
  const lines = dom.editor.value.split("\n");
  const count = Math.max(1, lines.length);
  state.activeLine = getActiveLineNumber();

  // Build gutter line numbers
  const gutterFrag = document.createDocumentFragment();
  const hlFrag = document.createDocumentFragment();

  for (let i = 1; i <= count; i++) {
    const isErr = state.errorLine === i;
    const isAct = state.activeLine === i;

    const gLine = el("div", `gutter-line${isAct ? " is-active" : ""}${isErr ? " is-error" : ""}`);
    if (isErr) {
      gLine.appendChild(el("span", "error-dot"));
    }
    gLine.appendChild(el("span", null, String(i)));
    gutterFrag.appendChild(gLine);

    const hRow = el("div", `highlight-row${isErr ? " is-error" : isAct ? " is-active" : ""}`);
    hlFrag.appendChild(hRow);
  }

  dom.editorGutter.innerHTML = "";
  dom.editorGutter.appendChild(gutterFrag);
  dom.editorHighlightLayer.innerHTML = "";
  dom.editorHighlightLayer.appendChild(hlFrag);

  syncEditorScroll();
}

function syncEditorScroll() {
  dom.editorGutter.scrollTop = dom.editor.scrollTop;
  dom.editorHighlightLayer.style.transform = `translateY(-${dom.editor.scrollTop}px)`;
}

function setupEditor() {
  dom.editor.addEventListener("input", () => {
    if (state.errorLine !== null) {
      state.errorLine = null;
      setStatus("Ready", "ready");
    }
    updateEditorChrome();
  });

  dom.editor.addEventListener("scroll", syncEditorScroll);
  dom.editor.addEventListener("click", updateEditorChrome);
  dom.editor.addEventListener("keyup", (e) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(e.key)) {
      updateEditorChrome();
    }
  });

  dom.editor.addEventListener("keydown", (e) => {
    // Tab inserts 2 spaces
    if (e.key === "Tab") {
      e.preventDefault();
      const start = dom.editor.selectionStart;
      const end = dom.editor.selectionEnd;
      const val = dom.editor.value;
      dom.editor.value = val.slice(0, start) + "  " + val.slice(end);
      dom.editor.selectionStart = dom.editor.selectionEnd = start + 2;
      updateEditorChrome();
      return;
    }

    // Ctrl+Enter / Cmd+Enter runs program
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      runCurrentProgram();
    }
  });
}

// ==================== Running & Displaying Results ====================
function clearResults() {
  state.errorLine = null;
  state.hasRun = false;
  dom.errorCardContainer.innerHTML = "";
  dom.outputLines.innerHTML = `
    <div class="empty-state">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9"/>
        <path d="M10 8.5l5 3.5-5 3.5v-7z"/>
      </svg>
      <p>Press <strong>Run</strong> to see your language come alive</p>
    </div>
  `;
  renderCanvasCommands(dom.canvas, []);
  updateEditorChrome();
}

function renderErrorCard({ title, message, suggestion, isStepLimit = false }) {
  dom.errorCardContainer.innerHTML = "";
  const card = el("div", `error-card${isStepLimit ? " is-step-limit" : ""}`);
  card.setAttribute("role", "alert");
  card.appendChild(el("h3", "error-card-title", title));
  card.appendChild(el("p", "error-card-msg", message));
  if (suggestion) {
    card.appendChild(el("p", "error-card-hint", suggestion));
  }
  dom.errorCardContainer.appendChild(card);
}

function renderOutputLines(lines) {
  dom.outputLines.innerHTML = "";
  if (!lines || lines.length === 0) {
    const empty = el("div", "empty-state");
    empty.appendChild(el("p", null, "Program finished with no text output."));
    dom.outputLines.appendChild(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const line of lines) {
    frag.appendChild(el("div", "output-line", line));
  }
  dom.outputLines.appendChild(frag);
}

function formatGeneratedJsWithLineMap(code, lineMap) {
  if (!code) return "// No JavaScript generated";
  return code
    .split("\n")
    .map((line, i) => {
      const genNo = i + 1;
      const srcNo = lineMap[genNo];
      const tag = srcNo ? `  /* L${srcNo} */` : "";
      return `${String(genNo).padStart(3, " ")} | ${line}${tag}`;
    })
    .join("\n");
}

function runCurrentProgram() {
  const irCheck = validateIR(state.activeIR);
  if (!irCheck.valid) {
    renderErrorCard({
      title: "Language IR issue",
      message: irCheck.errors[0],
      suggestion: "Select a starter preset to reset the language definition.",
    });
    setStatus("IR invalid", "error");
    return;
  }

  const source = dom.editor.value;
  const compiled = compile(source, state.activeIR);
  state.lastCompiled = compiled;
  dom.generatedJsView.textContent = formatGeneratedJsWithLineMap(compiled.code, compiled.lineMap);

  if (!compiled.ok) {
    state.errorLine = compiled.error.line;
    updateEditorChrome();
    dom.outputLines.innerHTML = "";
    renderErrorCard({
      title: `Check line ${compiled.error.line}`,
      message: compiled.error.message,
      suggestion: compiled.error.suggestion,
    });
    setStatus(`Check line ${compiled.error.line}`, "error");
    return;
  }

  const result = runInSandbox(compiled.code);
  renderCanvasCommands(dom.canvas, result.commands);

  if (!result.ok) {
    state.errorLine = result.error.line;
    updateEditorChrome();
    renderOutputLines(result.output);
    const isStepLimit = result.error.kind === "step_limit";
    renderErrorCard({
      title: isStepLimit ? `Loop guard triggered (line ${result.error.line})` : `Runtime issue (line ${result.error.line})`,
      message: result.error.message,
      suggestion: isStepLimit
        ? "Make sure your loop variable moves toward stopping the condition."
        : "Check variable names, numbers, and spelling on that line.",
      isStepLimit,
    });
    setStatus(isStepLimit ? `Stopped line ${result.error.line}` : `Check line ${result.error.line}`, isStepLimit ? "warn" : "error");
    return;
  }

  state.errorLine = null;
  state.hasRun = true;
  dom.errorCardContainer.innerHTML = "";
  updateEditorChrome();
  renderOutputLines(result.output);

  // If canvas commands were emitted and view was Output-only, gently show Both
  if (result.commands.length > 0 && dom.resultBody.dataset.mode === "output") {
    setResultMode("both");
  }

  const msLabel = result.durationMs < 1 ? "<1ms" : `${result.durationMs}ms`;
  setStatus(`Ran in ${msLabel}`, "ok");
}

// ==================== Auto-Tests ====================
function resetTestsPanel() {
  const total = (state.activeIR.tests || []).length;
  dom.testsSummary.textContent = total
    ? `${total} test${total === 1 ? "" : "s"} ready for ${state.activeIR.meta.name}`
    : "No tests defined in this language yet";
  dom.testsResults.innerHTML = "";
}

function runAllTests() {
  const tests = state.activeIR.tests || [];
  dom.testsResults.innerHTML = "";
  if (tests.length === 0) {
    dom.testsSummary.textContent = "No tests defined.";
    return;
  }

  let passed = 0;
  for (const test of tests) {
    const compiled = compile(test.code, state.activeIR);
    let ok = false;
    let detail = "";

    if (!compiled.ok) {
      detail = `Compile error line ${compiled.error.line}: ${compiled.error.message}`;
    } else {
      const res = runInSandbox(compiled.code);
      if (!res.ok) {
        detail = `Runtime error line ${res.error.line}: ${res.error.message}`;
      } else {
        const expected = test.expectedOutput.map(String);
        const actual = res.output.map(String);
        ok =
          expected.length === actual.length &&
          expected.every((val, i) => val === actual[i]);
        if (!ok) {
          detail = `Expected: ${JSON.stringify(expected)} | Got: ${JSON.stringify(actual)}`;
        }
      }
    }

    if (ok) passed += 1;

    const row = el("div", "test-row");
    const head = el("div", "test-row-head");
    head.appendChild(el("span", null, test.name));
    head.appendChild(el("span", `test-badge ${ok ? "pass" : "fail"}`, ok ? "PASS" : "FAIL"));
    row.appendChild(head);
    if (detail) {
      row.appendChild(el("div", "test-diff", detail));
    }
    dom.testsResults.appendChild(row);
  }

  dom.testsSummary.textContent = `${passed} / ${tests.length} passed`;
}

// ==================== Result Mode & Bottom Strip Tabs ====================
function setResultMode(mode) {
  dom.resultBody.dataset.mode = mode;
  for (const btn of dom.resultModeBtns) {
    btn.setAttribute("aria-selected", String(btn.dataset.resultMode === mode));
  }
}

function setStripTab(tabId) {
  for (const tab of dom.stripTabs) {
    tab.setAttribute("aria-selected", String(tab.dataset.stripTab === tabId));
  }
  for (const [key, panel] of Object.entries(dom.stripPanels)) {
    panel.hidden = key !== tabId;
  }
  if (dom.bottomStrip.dataset.collapsed === "true") {
    setStripCollapsed(false);
  }
}

function setStripCollapsed(collapsed) {
  dom.bottomStrip.dataset.collapsed = String(collapsed);
  dom.toggleStripBtn.setAttribute("aria-expanded", String(!collapsed));
  dom.toggleStripBtn.setAttribute("aria-label", collapsed ? "Expand inspector strip" : "Collapse inspector strip");
}

// ==================== Draggable Resize Gutters ====================
function setupResizeGutters() {
  const applyWidths = () => {
    dom.workspace.style.setProperty("--left-w", `${state.leftPct}%`);
    dom.workspace.style.setProperty("--right-w", `${state.rightPct}%`);
  };

  const attachDrag = (gutterEl, side) => {
    let dragging = false;

    gutterEl.addEventListener("pointerdown", (e) => {
      dragging = true;
      gutterEl.classList.add("dragging");
      gutterEl.setPointerCapture(e.pointerId);
    });

    gutterEl.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const rect = dom.workspace.getBoundingClientRect();
      const relX = e.clientX - rect.left;
      const pct = (relX / rect.width) * 100;

      if (side === "left") {
        state.leftPct = Math.max(18, Math.min(48, pct));
      } else {
        state.rightPct = Math.max(18, Math.min(48, 100 - pct));
      }
      applyWidths();
    });

    const endDrag = () => {
      dragging = false;
      gutterEl.classList.remove("dragging");
    };
    gutterEl.addEventListener("pointerup", endDrag);
    gutterEl.addEventListener("pointercancel", endDrag);

    // Keyboard resize support
    gutterEl.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const delta = e.key === "ArrowRight" ? 2 : -2;
      if (side === "left") {
        state.leftPct = Math.max(18, Math.min(48, state.leftPct + delta));
      } else {
        state.rightPct = Math.max(18, Math.min(48, state.rightPct - delta));
      }
      applyWidths();
    });
  };

  attachDrag(dom.gutterLeft, "left");
  attachDrag(dom.gutterRight, "right");
  applyWidths();
}

// ==================== Mobile Pane Switcher ====================
function setupMobileTabs() {
  for (const tab of dom.mobileTabs) {
    tab.addEventListener("click", () => {
      const target = tab.dataset.pane;
      dom.workspace.dataset.activePane = target;
      for (const t of dom.mobileTabs) {
        t.setAttribute("aria-selected", String(t === tab));
      }
    });
  }
}

// ==================== Boot ====================
function init() {
  // Show Cmd+Enter on macOS
  if (/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "")) {
    dom.runShortcutHint.textContent = "Cmd+Enter";
  }

  populatePresetSelect();
  setupWelcomeDialog();
  setupEditor();
  setupResizeGutters();
  setupMobileTabs();

  // Top bar bindings
  dom.presetSelect.addEventListener("change", () => {
    const val = dom.presetSelect.value;
    if (val === "scratch") {
      loadScratchIR();
    } else {
      loadPreset(val, { autoRun: true });
    }
  });

  dom.langNameInput.addEventListener("input", () => {
    state.activeIR.meta.name = dom.langNameInput.value.trim() || "Untitled Language";
    renderRulesPanel();
  });

  dom.runBtn.addEventListener("click", runCurrentProgram);
  dom.clearOutputBtn.addEventListener("click", () => {
    clearResults();
    setStatus("Ready", "ready");
  });

  // Result view mode toggle
  for (const btn of dom.resultModeBtns) {
    btn.addEventListener("click", () => setResultMode(btn.dataset.resultMode));
  }

  // Bottom strip controls
  dom.toggleStripBtn.addEventListener("click", () => {
    setStripCollapsed(dom.bottomStrip.dataset.collapsed !== "true");
  });
  for (const tab of dom.stripTabs) {
    tab.addEventListener("click", () => setStripTab(tab.dataset.stripTab));
  }
  dom.runTestsBtn.addEventListener("click", runAllTests);

  // Global shortcut when focus isn't inside textarea
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && document.activeElement !== dom.editor) {
      e.preventDefault();
      runCurrentProgram();
    }
  });

  // Initial load
  loadPreset("english-like", { autoRun: false });

  // Open welcome modal on first visit
  if (!readHideWelcome()) {
    dom.welcomeDialog.showModal();
  }
}

init();
