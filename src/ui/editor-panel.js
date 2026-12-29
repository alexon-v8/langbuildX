/**
 * langbuildX — Editor & Bottom Inspector Panel
 * Code textarea, synced line-number gutter, active/error highlights,
 * Tab -> 2 spaces, Generated JS, Manifest JSON, and isolated Web Worker Auto-Tests.
 */

import { runBundleAsync } from "../sandbox.js";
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
  if (!dom.editor) return 1;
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

  dom.editorGutter.textContent = "";
  dom.editorGutter.appendChild(gutterFrag);
  dom.editorHighlightLayer.textContent = "";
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

  if (dom.editorShell) {
    dom.editorShell.classList.remove("flash-insert");
    void dom.editorShell.offsetWidth;
    dom.editorShell.classList.add("flash-insert");
  }
}

export function formatGeneratedJsWithLineMap(code, lineMap) {
  if (!code) return "// No JavaScript generated";
  const map = lineMap && typeof lineMap === "object" ? lineMap : {};
  return String(code)
    .split("\n")
    .map((line, i) => {
      const genNo = i + 1;
      const srcNo = map[genNo];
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
  const tests = Array.isArray(state.bundle?.tests) ? state.bundle.tests : [];
  const total = tests.length;
  const hasResults = dom.testsResults && dom.testsResults.children.length > 0;
  if (!dom.testsSummary) return;
  if (!state.bundle) {
    dom.testsSummary.textContent = "No language bundle loaded";
    return;
  }
  if (hasResults) {
    dom.testsSummary.textContent = total
      ? `Bundle updated — click Run All Tests to re-check (${total})`
      : "No tests defined in tests.json yet";
  } else {
    dom.testsSummary.textContent = total
      ? `${total} test${total === 1 ? "" : "s"} ready for ${state.bundle.manifest?.name || "language"}`
      : "No tests defined in tests.json yet";
  }
}

export function syncJsonAndTests() {
  const bundle = getState().bundle;
  if (dom.languageJsonView) {
    dom.languageJsonView.textContent = bundle?.manifest
      ? JSON.stringify(bundle.manifest, null, 2)
      : "// No language manifest loaded";
  }
  refreshTestsSummary();
}

export function resetTestsPanel() {
  if (dom.testsResults) dom.testsResults.textContent = "";
  refreshTestsSummary();
}

export async function runAllTests() {
  const state = getState();
  if (!state.bundle) {
    showToast("Open a .lbx bundle or create an Empty Skeleton first.", "warn");
    return;
  }
  if (!state.bundleTrusted) {
    if (dom.testsSummary) {
      dom.testsSummary.textContent = "Blocked: click Trust & Run banner before running tests.";
    }
    showToast("Trust this .lbx bundle before running Auto-Tests.", "warn");
    return;
  }

  const tests = Array.isArray(state.bundle.tests) ? state.bundle.tests : [];
  if (dom.testsResults) dom.testsResults.textContent = "";
  if (tests.length === 0) {
    if (dom.testsSummary) dom.testsSummary.textContent = "No tests defined in tests.json.";
    return;
  }

  if (dom.runTestsBtn) dom.runTestsBtn.disabled = true;
  if (dom.testsSummary) {
    dom.testsSummary.textContent = `Running ${tests.length} test${tests.length === 1 ? "" : "s"}…`;
  }

  try {
    let passed = 0;
    for (const test of tests) {
      let ok = false;
      let detail = "";

      const res = await runBundleAsync({
        compilerCode: state.bundle.compilerCode || "",
        runtimeCode: state.bundle.runtimeCode || "",
        source: String(test.code ?? ""),
      });

      if (!res.ok) {
        if (test.expectNoError === false) {
          ok = true;
        } else {
          detail = `Error${res.error?.line ? ` (line ${res.error.line})` : ""}: ${res.error?.message || "Execution failed"}`;
        }
      } else {
        const failures = [];
        if (Array.isArray(test.expectOutput)) {
          const expected = test.expectOutput.map(String);
          const actual = (res.output || []).map(String);
          const match = expected.length === actual.length && expected.every((val, i) => val === actual[i]);
          if (!match) {
            failures.push(`Expected output: ${JSON.stringify(expected)} | Got: ${JSON.stringify(actual)}`);
          }
        }
        if (typeof test.expectViews === "number") {
          const gotViews = Array.isArray(res.views) ? res.views.length : 0;
          if (gotViews < test.expectViews) {
            failures.push(`Expected >= ${test.expectViews} views | Got: ${gotViews}`);
          }
        } else if (Array.isArray(test.expectViews)) {
          const actualTypes = (res.views || []).map((v) => v?.type).filter(Boolean);
          for (const reqType of test.expectViews) {
            if (!actualTypes.includes(reqType)) {
              failures.push(`Missing view type "${reqType}"`);
            }
          }
        }
        ok = failures.length === 0;
        detail = failures.join("; ");
      }

      if (ok) passed += 1;

      const row = el("div", "test-row");
      const head = el("div", "test-row-head");
      head.appendChild(el("span", null, test.name || "Unnamed test"));
      head.appendChild(el("span", `test-badge ${ok ? "pass" : "fail"}`, ok ? "PASS" : "FAIL"));
      row.appendChild(head);
      if (detail) {
        row.appendChild(el("div", "test-diff", detail));
      }
      dom.testsResults?.appendChild(row);
    }

    if (dom.testsSummary) {
      dom.testsSummary.textContent = `${passed} / ${tests.length} passed`;
    }
  } finally {
    if (dom.runTestsBtn) dom.runTestsBtn.disabled = false;
  }
}

export function setStripTab(tabId) {
  for (const tab of dom.stripTabs || []) {
    tab.setAttribute("aria-selected", String(tab.dataset.stripTab === tabId));
  }
  for (const [key, panel] of Object.entries(dom.stripPanels || {})) {
    if (panel) panel.hidden = key !== tabId;
  }
  if (dom.bottomStrip?.dataset.collapsed === "true") {
    setStripCollapsed(false);
  }
}

export function setStripCollapsed(collapsed) {
  if (!dom.bottomStrip || !dom.toggleStripBtn) return;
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

  if (dom.editor) {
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
  }

  dom.toggleStripBtn?.addEventListener("click", () => {
    setStripCollapsed(dom.bottomStrip?.dataset.collapsed !== "true");
  });
  for (const tab of dom.stripTabs) {
    tab.addEventListener("click", () => setStripTab(tab.dataset.stripTab));
  }
  dom.runTestsBtn?.addEventListener("click", () => {
    runAllTests();
  });

  subscribe("bundle-changed", syncJsonAndTests);
  subscribe("insert-snippet", insertSnippetIntoEditor);
}
