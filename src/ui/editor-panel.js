/**
 * langbuildX — Editor & Bottom Inspector Panel
 * Code textarea, synced line-number gutter, active/error highlights,
 * Tab -> 2 spaces, Generated JS, Language JSON, and async Auto-Tests.
 */

import { compile } from "../compiler.js";
import { runInSandboxAsync } from "../sandbox.js";
import {
  getState,
  el,
  subscribe,
  registerEditorValueGetter,
  scheduleSave,
  setStatus,
  showToast,
} from "../state.js";

const dom = {};
let onRunHandler = () => {};

export function getEditorValue() {
  return dom.editor ? dom.editor.value : "";
}

export function setEditorValue(val) {
  if (dom.editor) dom.editor.value = val ?? "";
}

export function getEditorEl() {
  return dom.editor;
}

function getActiveLineNumber() {
  const pos = dom.editor.selectionStart || 0;
  return dom.editor.value.slice(0, pos).split("\n").length;
}

export function syncEditorScroll() {
  if (!dom.editor || !dom.editorGutter || !dom.editorHighlightLayer) return;
  dom.editorGutter.scrollTop = dom.editor.scrollTop;
  dom.editorHighlightLayer.style.transform = `translateY(-${dom.editor.scrollTop}px)`;
}

export function updateEditorChrome() {
  if (!dom.editor || !dom.editorGutter || !dom.editorHighlightLayer) return;
  const state = getState();
  const lines = dom.editor.value.split("\n");
  const count = Math.max(1, lines.length);
  state.activeLine = getActiveLineNumber();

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

export function insertSnippetIntoEditor(snippet) {
  const state = getState();
  const editor = dom.editor;
  if (!editor) return;
  const val = editor.value;
  const start = editor.selectionStart ?? val.length;
  const end = editor.selectionEnd ?? val.length;
  const before = val.slice(0, start);
  const after = val.slice(end);

  const lineStart = before.lastIndexOf("\n") + 1;
  const currentLineBefore = before.slice(lineStart);
  const prefix = currentLineBefore.trim().length > 0 ? "\n" : "";
  const suffix = after.length > 0 && !after.startsWith("\n") ? "\n" : "";

  const inserted = `${prefix}${snippet}${suffix}`;
  editor.value = before + inserted + after;
  const nextCursor = start + prefix.length + snippet.length;
  editor.focus();
  editor.setSelectionRange(nextCursor, nextCursor);

  if (state.errorLine !== null) {
    state.errorLine = null;
    setStatus("Ready", "ready");
  }
  updateEditorChrome();
  scheduleSave();

  dom.editorShell.classList.remove("flash-insert");
  void dom.editorShell.offsetWidth;
  dom.editorShell.classList.add("flash-insert");
}

export function formatGeneratedJsWithLineMap(code, lineMap) {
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

export function setGeneratedJsText(text) {
  if (dom.generatedJsView) dom.generatedJsView.textContent = text;
}

export function refreshTestsSummary() {
  const state = getState();
  const total = (state.activeIR.tests || []).length;
  const hasResults = dom.testsResults && dom.testsResults.children.length > 0;
  if (!dom.testsSummary) return;
  if (hasResults) {
    dom.testsSummary.textContent = total
      ? `Rules changed — click Run All Tests to re-check (${total})`
      : "No tests defined in this language yet";
  } else {
    dom.testsSummary.textContent = total
      ? `${total} test${total === 1 ? "" : "s"} ready for ${state.activeIR.meta.name}`
      : "No tests defined in this language yet";
  }
}

export function syncJsonAndTests() {
  if (dom.languageJsonView) {
    dom.languageJsonView.textContent = JSON.stringify(getState().activeIR, null, 2);
  }
  refreshTestsSummary();
}

export function resetTestsPanel() {
  if (dom.testsResults) dom.testsResults.innerHTML = "";
  refreshTestsSummary();
}

export async function runAllTests() {
  const state = getState();
  if (state.untrustedJsMacros.length > 0 && !state.hasTrustedJsMacros) {
    if (dom.testsSummary) {
      dom.testsSummary.textContent = "Blocked: review JS macros banner before running tests.";
    }
    showToast("Review and trust or strip JS macros before running Auto-Tests.", "warn");
    return;
  }

  const tests = state.activeIR.tests || [];
  dom.testsResults.innerHTML = "";
  if (tests.length === 0) {
    dom.testsSummary.textContent = "No tests defined.";
    return;
  }

  if (dom.runTestsBtn) dom.runTestsBtn.disabled = true;
  dom.testsSummary.textContent = `Running ${tests.length} test${tests.length === 1 ? "" : "s"}…`;

  try {
    let passed = 0;
    for (const test of tests) {
      const compiled = compile(test.code, state.activeIR);
      let ok = false;
      let detail = "";

      if (!compiled.ok) {
        detail = `Compile error line ${compiled.error.line}: ${compiled.error.message}`;
      } else {
        const res = await runInSandboxAsync(compiled.code);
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
  } finally {
    if (dom.runTestsBtn) dom.runTestsBtn.disabled = false;
  }
}

export function setStripTab(tabId) {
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

export function setStripCollapsed(collapsed) {
  dom.bottomStrip.dataset.collapsed = String(collapsed);
  dom.toggleStripBtn.setAttribute("aria-expanded", String(!collapsed));
  dom.toggleStripBtn.setAttribute(
    "aria-label",
    collapsed ? "Expand inspector strip" : "Collapse inspector strip"
  );
}

export function initEditorPanel({ onRun } = {}) {
  if (typeof onRun === "function") onRunHandler = onRun;

  dom.editorShell = document.getElementById("editor-shell");
  dom.editor = document.getElementById("code-editor");
  dom.editorGutter = document.getElementById("editor-gutter");
  dom.editorHighlightLayer = document.getElementById("editor-highlight-layer");

  dom.bottomStrip = document.getElementById("bottom-strip");
  dom.toggleStripBtn = document.getElementById("toggle-strip-btn");
  dom.stripTabs = Array.from(document.querySelectorAll(".strip-tab"));
  dom.stripPanels = {
    js: document.getElementById("panel-js"),
    json: document.getElementById("panel-json"),
    tests: document.getElementById("panel-tests"),
  };
  dom.generatedJsView = document.getElementById("generated-js-view");
  dom.languageJsonView = document.getElementById("language-json-view");
  dom.runTestsBtn = document.getElementById("run-tests-btn");
  dom.testsSummary = document.getElementById("tests-summary");
  dom.testsResults = document.getElementById("tests-results");

  registerEditorValueGetter(getEditorValue);

  dom.editor.addEventListener("input", () => {
    const state = getState();
    if (state.errorLine !== null) {
      state.errorLine = null;
      setStatus("Ready", "ready");
    }
    updateEditorChrome();
    scheduleSave();
  });

  dom.editor.addEventListener("scroll", syncEditorScroll);
  dom.editor.addEventListener("click", updateEditorChrome);
  dom.editor.addEventListener("keyup", (e) => {
    if (
      ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(
        e.key
      )
    ) {
      updateEditorChrome();
    }
  });

  dom.editor.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const start = dom.editor.selectionStart;
      const end = dom.editor.selectionEnd;
      const val = dom.editor.value;
      dom.editor.value = val.slice(0, start) + "  " + val.slice(end);
      dom.editor.selectionStart = dom.editor.selectionEnd = start + 2;
      updateEditorChrome();
      scheduleSave();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      onRunHandler();
    }
  });

  dom.toggleStripBtn.addEventListener("click", () => {
    setStripCollapsed(dom.bottomStrip.dataset.collapsed !== "true");
  });
  for (const tab of dom.stripTabs) {
    tab.addEventListener("click", () => setStripTab(tab.dataset.stripTab));
  }
  dom.runTestsBtn.addEventListener("click", () => {
    runAllTests();
  });

  subscribe("ir-meta-changed", syncJsonAndTests);
  subscribe("insert-snippet", insertSnippetIntoEditor);
}
