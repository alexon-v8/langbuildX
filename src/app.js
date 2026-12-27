/**
 * langbuildX — Phase 2 Studio Controller
 * Connects the UI shell, visual rule builder, Quick Style Bar, accordions,
 * editable rule cards, slot pills, collision warnings, custom MACRO shortcuts,
 * editable operators, sticky Cheat-Sheet strip, localStorage auto-save/restore,
 * Save/Export dropdown, drag-and-drop .langpack.json import, dynamic compiler,
 * sandboxed runner, Auto-Tests, and resizable panes.
 */

import { PRESETS, BLANK_IR, VALID_OPERATORS, cloneIR, validateIR } from "./ir-schema.js";
import { compile, extractRuleSlots } from "./compiler.js";
import { runInSandbox, renderCanvasCommands } from "./sandbox.js";
import {
  STORAGE_KEY,
  loadWorkspaceState,
  saveWorkspaceStateNow,
  createDebouncedSaver,
  exportLangpack,
  parseLangpack,
  exportStandaloneHTML,
} from "./storage.js";
import {
  AI_PRESETS,
  loadEngineConfig,
  saveEngineConfig,
  fetchModels,
  testConnection,
  pingChat,
  buildLocalWeightCommands,
} from "./ai-connector.js";
import {
  STARTER_PROMPTS,
  MAX_REPAIR_RETRIES,
  createUndoSnapshot,
  runArchitectAgent,
} from "./ai-agent.js";
import { isNative, platform, openFile } from "./platform.js";

const STORAGE_HIDE_WELCOME = "langbuildx_hide_welcome";

const RULE_META = {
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

const ACCORDION_GROUPS = [
  { id: "talk", label: "Talk (Output)", actions: ["PRINT"] },
  { id: "remember", label: "Remember (Variables)", actions: ["SET_VAR"] },
  { id: "decide", label: "Decide (If / Else)", actions: ["IF", "ELSE"] },
  { id: "repeat", label: "Repeat (Loops)", actions: ["REPEAT_N", "WHILE"] },
  { id: "draw", label: "Draw (Canvas)", actions: ["CLEAR_CANVAS", "DRAW_CIRCLE", "DRAW_RECT", "DRAW_LINE"] },
  { id: "shortcuts", label: "Custom Shortcuts", actions: ["MACRO"], isMacros: true },
  { id: "operators", label: "Words & Math (Operators)", isOperators: true },
];

const OPERATOR_LABELS = {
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
  leftPct: 30,
  rightPct: 30,
  openAccordions: new Set(["talk"]),
  macroFormOpen: false,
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
  },
};

// Keep references to rendered rule card elements for live in-place updates
const cardRefs = new Map();
let saveIndicatorTimer = null;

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
  saveIndicator: document.getElementById("save-indicator"),
  statusPill: document.getElementById("status-pill"),

  saveExportWrap: document.getElementById("save-export-wrap"),
  saveExportBtn: document.getElementById("save-export-btn"),
  saveExportDropdown: document.getElementById("save-export-dropdown"),
  exportLangpackBtn: document.getElementById("export-langpack-btn"),
  importLangpackBtn: document.getElementById("import-langpack-btn"),
  exportHtmlBtn: document.getElementById("export-html-btn"),
  resetDemoBtn: document.getElementById("reset-demo-btn"),
  importLangpackInput: document.getElementById("import-langpack-input"),

  resetConfirmDialog: document.getElementById("reset-confirm-dialog"),
  resetCancelBtn: document.getElementById("reset-cancel-btn"),
  resetConfirmBtn: document.getElementById("reset-confirm-btn"),

  workspace: document.getElementById("workspace"),
  dropZoneOverlay: document.getElementById("drop-zone-overlay"),
  mobileTabs: Array.from(document.querySelectorAll(".mobile-tabs [role='tab']")),
  gutterLeft: document.getElementById("gutter-left"),
  gutterRight: document.getElementById("gutter-right"),

  blockStyleBadge: document.getElementById("block-style-badge"),
  styleCaseSensitive: document.getElementById("style-case-sensitive"),
  styleCommentPrefix: document.getElementById("style-comment-prefix"),
  styleBlockStyle: document.getElementById("style-block-style"),
  styleEndKeywordWrap: document.getElementById("style-end-keyword-wrap"),
  styleEndKeyword: document.getElementById("style-end-keyword"),
  rulesAccordions: document.getElementById("rules-accordions"),
  cheatsheetChips: document.getElementById("cheatsheet-chips"),

  editorShell: document.getElementById("editor-shell"),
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

  engineBtn: document.getElementById("engine-btn"),
  engineStatusDot: document.getElementById("engine-status-dot"),
  engineDrawer: document.getElementById("engine-drawer"),
  engineCloseBtn: document.getElementById("engine-close-btn"),
  engineStatusPill: document.getElementById("engine-status-pill"),
  engineNativeBadge: document.getElementById("engine-native-badge"),
  engineTabs: Array.from(document.querySelectorAll("[data-engine-tab]")),
  enginePanels: {
    link: document.getElementById("engine-panel-link"),
    local: document.getElementById("engine-panel-local"),
  },
  enginePresets: document.getElementById("engine-presets"),
  engineUrlInput: document.getElementById("engine-url-input"),
  engineKeyInput: document.getElementById("engine-key-input"),
  engineKeyToggle: document.getElementById("engine-key-toggle"),
  engineRememberKey: document.getElementById("engine-remember-key"),
  engineFetchModelsBtn: document.getElementById("engine-fetch-models-btn"),
  engineModelInput: document.getElementById("engine-model-input"),
  engineModelsDatalist: document.getElementById("engine-models-datalist"),
  engineTestBtn: document.getElementById("engine-test-btn"),
  enginePingChatBtn: document.getElementById("engine-ping-chat-btn"),
  engineResultBox: document.getElementById("engine-result-box"),
  engineHfInput: document.getElementById("engine-hf-input"),
  engineLocalCommands: document.getElementById("engine-local-commands"),
  engineConnect8080Btn: document.getElementById("engine-connect-8080-btn"),

  aiArchitectBtn: document.getElementById("ai-architect-btn"),
  aiPanel: document.getElementById("ai-architect-panel"),
  aiShortcutHint: document.getElementById("ai-shortcut-hint"),
  aiPanelCloseBtn: document.getElementById("ai-panel-close-btn"),
  aiEmptyState: document.getElementById("ai-empty-state"),
  aiConnectEngineBtn: document.getElementById("ai-connect-engine-btn"),
  aiConnectedState: document.getElementById("ai-connected-state"),
  aiStarterChips: document.getElementById("ai-starter-chips"),
  aiPromptInput: document.getElementById("ai-prompt-input"),
  aiSubmitBtn: document.getElementById("ai-submit-btn"),
  aiCancelBtn: document.getElementById("ai-cancel-btn"),
  aiStepTracker: document.getElementById("ai-step-tracker"),
  aiStepPills: Array.from(document.querySelectorAll(".ai-step-pill")),
  aiRetryPill: document.getElementById("ai-retry-pill"),
  aiPreviewCard: document.getElementById("ai-preview-card"),
  aiPreviewTestsBadge: document.getElementById("ai-preview-tests-badge"),
  aiPreviewExplanation: document.getElementById("ai-preview-explanation"),
  aiPreviewDiff: document.getElementById("ai-preview-diff"),
  aiApplyBtn: document.getElementById("ai-apply-btn"),
  aiDiscardBtn: document.getElementById("ai-discard-btn"),
  aiErrorCard: document.getElementById("ai-error-card"),
  aiErrorMessage: document.getElementById("ai-error-message"),
  aiRetryBtn: document.getElementById("ai-retry-btn"),
  aiErrorDetailsWrap: document.getElementById("ai-error-details-wrap"),
  aiErrorDetails: document.getElementById("ai-error-details"),
  aiUndoBar: document.getElementById("ai-undo-bar"),
  aiUndoBtn: document.getElementById("ai-undo-btn"),
  aiUndoDismissBtn: document.getElementById("ai-undo-dismiss-btn"),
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

function flashSaveIndicator() {
  if (!dom.saveIndicator) return;
  dom.saveIndicator.classList.add("is-visible");
  if (saveIndicatorTimer) clearTimeout(saveIndicatorTimer);
  saveIndicatorTimer = setTimeout(() => {
    dom.saveIndicator.classList.remove("is-visible");
  }, 1800);
}

const debouncedSaver = createDebouncedSaver((payload) => {
  const ok = saveWorkspaceStateNow(payload);
  if (ok) flashSaveIndicator();
}, 300);

function scheduleSave() {
  debouncedSaver.schedule({
    presetId: state.presetId,
    activeIR: cloneIR(state.activeIR),
    code: dom.editor.value,
  });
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

// ==================== Slot Helpers, Previews & Collision Checks ====================
function getSlotKind(slotName) {
  const n = String(slotName).toLowerCase();
  if (n === "name") return "name";
  if (n === "cond" || n === "condition") return "cond";
  if (["expr", "value", "message", "count", "times"].includes(n)) return "value";
  return "other";
}

function sampleValueForSlot(slotName, action) {
  const n = String(slotName).toLowerCase();
  const gtWord = (state.activeIR.operators && state.activeIR.operators[">"]) || ">";
  if (n === "name") return "score";
  if (n === "cond" || n === "condition") return `score ${gtWord} 10`;
  if (n === "count" || n === "times") return "3";
  if (n === "expr" || n === "value" || n === "message") {
    return action === "SET_VAR" ? "10" : '"Hello!"';
  }
  if (n === "x") return "160";
  if (n === "y") return "120";
  if (n === "r" || n === "size") return "24";
  if (n === "w") return "60";
  if (n === "h") return "30";
  if (n === "x1") return "20";
  if (n === "y1") return "20";
  if (n === "x2") return "140";
  if (n === "y2") return "100";
  if (n === "color") return '"#6ea8fe"';
  return '"Hello!"';
}

function generateLivePreview(rule) {
  const pattern = String(rule.pattern || "").trim();
  if (!pattern) return "";
  return pattern.replace(/\{([a-zA-Z_][\w]*)\}/g, (_, slot) =>
    sampleValueForSlot(slot, rule.action)
  );
}

function normalizePattern(pattern) {
  const trimmed = String(pattern || "").trim().replace(/\s+/g, " ");
  return state.activeIR.meta.caseSensitive ? trimmed : trimmed.toLowerCase();
}

function patternShape(pattern) {
  const norm = normalizePattern(pattern);
  const replaced = norm.replace(/\{[a-zA-Z_][\w]*\}/g, "{_}");
  const firstSlotIdx = norm.indexOf("{");
  const prefix = (firstSlotIdx === -1 ? norm : norm.slice(0, firstSlotIdx)).trim();
  return { norm, replaced, prefix };
}

function computeRuleWarnings(ir) {
  const rules = ir.rules || [];
  const warningsByIndex = rules.map(() => []);
  const shapes = rules.map((r) => patternShape(r.pattern));

  // Missing required {slot} checks
  rules.forEach((rule, idx) => {
    const meta = RULE_META[rule.action] || { requiredGroups: [] };
    const trimmed = String(rule.pattern || "").trim();
    if (!trimmed) {
      warningsByIndex[idx].push("Pattern cannot be empty.");
      return;
    }

    const slots = extractRuleSlots(trimmed);
    const slotSet = new Set(slots);

    for (const group of meta.requiredGroups) {
      const satisfied = group.some((name) => slotSet.has(name));
      if (!satisfied) {
        const label = group.length === 1 ? `{${group[0]}}` : group.map((g) => `{${g}}`).join(" or ");
        warningsByIndex[idx].push(`Missing required slot: ${label}`);
      }
    }
  });

  // Collision checks (same normalized shape or duplicate non-empty prefix with same slot count)
  for (let i = 0; i < rules.length; i++) {
    if (!shapes[i].norm) continue;
    for (let j = i + 1; j < rules.length; j++) {
      if (!shapes[j].norm) continue;
      const sameShape = shapes[i].replaced === shapes[j].replaced;
      const samePrefix =
        shapes[i].prefix &&
        shapes[j].prefix &&
        shapes[i].prefix === shapes[j].prefix &&
        extractRuleSlots(rules[i].pattern).length === extractRuleSlots(rules[j].pattern).length;

      if (sameShape || samePrefix) {
        warningsByIndex[i].push(`Collides with "${rules[j].pattern}"`);
        warningsByIndex[j].push(`Collides with "${rules[i].pattern}"`);
      }
    }
  }

  return warningsByIndex;
}

// ==================== Welcome Dialog ====================
function setupWelcomeDialog() {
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
      loadPreset(preset.id, { autoRun: true, save: true });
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
    loadScratchIR({ save: true });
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

// ==================== Presets & Quick Style Bar ====================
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

function syncQuickStyleBar() {
  const meta = state.activeIR.meta || {};
  const blockStyle = meta.blockStyle || "indent";
  dom.styleCaseSensitive.checked = Boolean(meta.caseSensitive);
  dom.styleCommentPrefix.value = meta.commentPrefix ?? "";
  dom.styleBlockStyle.value = blockStyle;
  dom.styleEndKeyword.value = meta.endKeyword || "end";
  dom.styleEndKeywordWrap.hidden = blockStyle !== "end_keyword";
  dom.blockStyleBadge.textContent =
    blockStyle === "end_keyword" ? `end: ${meta.endKeyword || "end"}` : "indent";
}

function setupQuickStyleBar() {
  dom.styleCaseSensitive.addEventListener("change", () => {
    state.activeIR.meta.caseSensitive = dom.styleCaseSensitive.checked;
    refreshWarningsAndDerivedViews();
    scheduleSave();
  });

  dom.styleCommentPrefix.addEventListener("input", () => {
    state.activeIR.meta.commentPrefix = dom.styleCommentPrefix.value;
    syncJsonAndTests();
    scheduleSave();
  });

  dom.styleBlockStyle.addEventListener("change", () => {
    const next = dom.styleBlockStyle.value;
    state.activeIR.meta.blockStyle = next;
    if (next === "end_keyword" && !state.activeIR.meta.endKeyword) {
      state.activeIR.meta.endKeyword = "end";
    }
    syncQuickStyleBar();
    syncJsonAndTests();
    scheduleSave();
  });

  dom.styleEndKeyword.addEventListener("input", () => {
    const val = dom.styleEndKeyword.value.trim();
    state.activeIR.meta.endKeyword = val || "end";
    dom.blockStyleBadge.textContent = `end: ${state.activeIR.meta.endKeyword}`;
    syncJsonAndTests();
    scheduleSave();
  });
}

// ==================== Visual Rule Builder (Accordions + Editable Cards) ====================
function createChevronSvg() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", "accordion-chevron");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M9 6l6 6-6 6");
  svg.appendChild(path);
  return svg;
}

function createTrashSvg() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const p1 = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p1.setAttribute("d", "M3 6h18");
  const p2 = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p2.setAttribute("d", "M8 6V4h8v2");
  const p3 = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p3.setAttribute("d", "M19 6l-1 14H6L5 6");
  svg.append(p1, p2, p3);
  return svg;
}

function insertTextAtCursor(inputEl, text) {
  const start = inputEl.selectionStart ?? inputEl.value.length;
  const end = inputEl.selectionEnd ?? inputEl.value.length;
  const before = inputEl.value.slice(0, start);
  const after = inputEl.value.slice(end);
  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const needsTrailingSpace = after.length > 0 && !/^\s/.test(after);
  const inserted = `${needsLeadingSpace ? " " : ""}${text}${needsTrailingSpace ? " " : ""}`;
  inputEl.value = before + inserted + after;
  const nextPos = start + inserted.length;
  inputEl.focus();
  inputEl.setSelectionRange(nextPos, nextPos);
  inputEl.dispatchEvent(new Event("input", { bubbles: true }));
}

function updateCardDerivedUI(idx, warnings) {
  const refs = cardRefs.get(idx);
  const rule = state.activeIR.rules[idx];
  if (!refs || !rule) return;

  // Slot pills
  const slots = extractRuleSlots(rule.pattern || "");
  refs.slotPills.innerHTML = "";
  if (slots.length > 0) {
    refs.slotPills.hidden = false;
    for (const s of slots) {
      const pill = el("span", "slot-pill", `{${s}}`);
      pill.dataset.kind = getSlotKind(s);
      refs.slotPills.appendChild(pill);
    }
  } else {
    refs.slotPills.hidden = true;
  }

  // Live preview
  const previewText = generateLivePreview(rule);
  refs.previewCode.textContent = previewText || "(empty pattern)";

  // Warnings
  refs.warningList.innerHTML = "";
  const list = warnings || [];
  refs.card.classList.toggle("has-warning", list.length > 0);
  for (const msg of list) {
    refs.warningList.appendChild(el("div", "rule-warning-badge", `⚠ ${msg}`));
  }
}

function buildRuleCard(rule, idx, warnings) {
  const meta = RULE_META[rule.action] || { title: rule.action, helperSlots: [] };
  const card = el("div", "rule-card");
  card.dataset.ruleIndex = String(idx);

  const head = el("div", "rule-card-head");
  head.appendChild(el("span", "rule-card-title", meta.title));

  const actionsWrap = el("div", "rule-card-actions");
  actionsWrap.appendChild(el("span", "rule-action-pill", rule.action));

  if (rule.action === "MACRO") {
    const delBtn = el("button", "rule-delete-btn");
    delBtn.type = "button";
    delBtn.title = "Delete custom shortcut";
    delBtn.setAttribute("aria-label", `Delete shortcut ${rule.pattern}`);
    delBtn.appendChild(createTrashSvg());
    delBtn.addEventListener("click", () => {
      state.activeIR.rules.splice(idx, 1);
      renderRulesPanel();
      scheduleSave();
    });
    actionsWrap.appendChild(delBtn);
  }
  head.appendChild(actionsWrap);
  card.appendChild(head);

  // Editable pattern input
  const input = document.createElement("input");
  input.type = "text";
  input.className = "rule-pattern-input";
  input.value = rule.pattern || "";
  input.spellcheck = false;
  input.setAttribute("aria-label", `${meta.title} pattern`);
  input.addEventListener("input", () => {
    state.activeIR.rules[idx].pattern = input.value;
    state.activeIR.rules[idx].example = generateLivePreview(state.activeIR.rules[idx]);
    refreshWarningsAndDerivedViews();
    scheduleSave();
  });
  card.appendChild(input);

  // Colored {slot} token pills
  const slotPills = el("div", "slot-pills");
  card.appendChild(slotPills);

  // Clickable "Insert {slot}" helper chips
  const helperSlots = [...meta.helperSlots];
  if (rule.action === "MACRO" && rule.template) {
    for (const s of extractRuleSlots(rule.template)) {
      if (!helperSlots.includes(s)) helperSlots.unshift(s);
    }
  }
  if (helperSlots.length > 0) {
    const helpers = el("div", "slot-helpers");
    helpers.appendChild(el("span", "slot-helper-label", "Insert:"));
    for (const slotName of helperSlots) {
      const chip = el("button", "slot-insert-btn", `{${slotName}}`);
      chip.type = "button";
      chip.title = `Insert {${slotName}} at cursor`;
      chip.addEventListener("click", () => insertTextAtCursor(input, `{${slotName}}`));
      helpers.appendChild(chip);
    }
    card.appendChild(helpers);
  }

  // Show target pattern for custom MACRO rules
  if (rule.action === "MACRO" && rule.template) {
    card.appendChild(el("div", "rule-macro-target", `→ triggers: ${rule.template}`));
  }

  // Live mini-preview
  const preview = el("div", "rule-preview");
  preview.appendChild(el("span", "rule-preview-label", "Example"));
  const previewCode = el("code", "rule-preview-code");
  preview.appendChild(previewCode);
  card.appendChild(preview);

  // Warning badges container
  const warningList = el("div", "rule-warning-list");
  card.appendChild(warningList);

  cardRefs.set(idx, { card, input, slotPills, previewCode, warningList });
  updateCardDerivedUI(idx, warnings);
  return card;
}

function buildMacroCreatorSection() {
  const wrap = el("div");
  wrap.style.display = "flex";
  wrap.style.flexDirection = "column";
  wrap.style.gap = "8px";

  if (!state.macroFormOpen) {
    const openBtn = el("button", "macro-create-btn", "+ Create Custom Word / Shortcut");
    openBtn.type = "button";
    openBtn.addEventListener("click", () => {
      state.macroFormOpen = true;
      state.openAccordions.add("shortcuts");
      renderRulesPanel();
    });
    wrap.appendChild(openBtn);
    return wrap;
  }

  const form = el("form", "macro-form");
  const targetRules = (state.activeIR.rules || []).filter((r) => r.action !== "MACRO" && r.pattern.trim());

  const phraseField = el("div", "macro-form-field");
  const phraseLabel = el("label", "macro-form-label", "New shortcut phrase (use {slots})");
  phraseLabel.htmlFor = "macro-phrase-input";
  const phraseInput = document.createElement("input");
  phraseInput.id = "macro-phrase-input";
  phraseInput.type = "text";
  phraseInput.className = "rule-pattern-input";
  phraseInput.placeholder = "e.g. shout {expr}";
  phraseInput.spellcheck = false;
  phraseInput.required = true;
  phraseField.append(phraseLabel, phraseInput);

  const targetField = el("div", "macro-form-field");
  const targetLabel = el("label", "macro-form-label", "Rule to trigger");
  targetLabel.htmlFor = "macro-target-select";
  const targetSelect = document.createElement("select");
  targetSelect.id = "macro-target-select";
  targetSelect.className = "macro-form-select";
  for (const tr of targetRules) {
    const opt = document.createElement("option");
    opt.value = tr.pattern;
    const meta = RULE_META[tr.action];
    opt.textContent = `${meta ? meta.title : tr.action}: ${tr.pattern}`;
    targetSelect.appendChild(opt);
  }
  const slotHint = el("span", "helper-text");
  slotHint.style.fontSize = "11px";
  const updateHint = () => {
    const slots = extractRuleSlots(targetSelect.value || "");
    slotHint.textContent = slots.length
      ? `Tip: include ${slots.map((s) => `{${s}}`).join(", ")} in your shortcut phrase.`
      : "Tip: this target rule takes no slots.";
  };
  targetSelect.addEventListener("change", updateHint);
  updateHint();
  targetField.append(targetLabel, targetSelect, slotHint);

  const actions = el("div", "macro-form-actions");
  const cancelBtn = el("button", "btn-ghost-sm", "Cancel");
  cancelBtn.type = "button";
  cancelBtn.addEventListener("click", () => {
    state.macroFormOpen = false;
    renderRulesPanel();
  });

  const submitBtn = el("button", "secondary-btn", "Add Shortcut");
  submitBtn.type = "submit";
  actions.append(cancelBtn, submitBtn);

  form.append(phraseField, targetField, actions);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const pattern = phraseInput.value.trim();
    const template = targetSelect.value.trim();
    if (!pattern || !template) return;

    state.activeIR.rules.push({
      id: `macro-${Date.now()}`,
      action: "MACRO",
      pattern,
      expandMode: "source",
      template,
      description: `Shortcut for ${template}`,
    });
    state.macroFormOpen = false;
    state.openAccordions.add("shortcuts");
    renderRulesPanel();
    scheduleSave();
  });

  wrap.appendChild(form);
  return wrap;
}

function buildOperatorsGrid() {
  const grid = el("div", "op-edit-grid");
  const ops = state.activeIR.operators || {};

  for (const sym of VALID_OPERATORS) {
    const row = el("label", "op-edit-row");
    row.title = OPERATOR_LABELS[sym] || sym;
    row.appendChild(el("span", "op-edit-sym", sym));

    const input = document.createElement("input");
    input.type = "text";
    input.className = "op-edit-input";
    input.value = ops[sym] ?? sym;
    input.spellcheck = false;
    input.setAttribute("aria-label", `Operator word for ${OPERATOR_LABELS[sym] || sym} (${sym})`);
    input.addEventListener("input", () => {
      if (!state.activeIR.operators) state.activeIR.operators = {};
      state.activeIR.operators[sym] = input.value;
      // Update previews & cheat-sheet in case condition preview uses '>'
      refreshWarningsAndDerivedViews();
      scheduleSave();
    });

    row.appendChild(input);
    grid.appendChild(row);
  }

  return grid;
}

function renderCheatSheet() {
  dom.cheatsheetChips.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (const rule of state.activeIR.rules || []) {
    const snippet = generateLivePreview(rule);
    if (!snippet) continue;
    const chip = el("button", "cheatsheet-chip", snippet);
    chip.type = "button";
    const meta = RULE_META[rule.action];
    chip.title = `Insert ${meta ? meta.title.toLowerCase() : rule.action}: ${snippet}`;
    chip.addEventListener("click", () => insertSnippetIntoEditor(snippet));
    frag.appendChild(chip);
  }
  dom.cheatsheetChips.appendChild(frag);
}

function insertSnippetIntoEditor(snippet) {
  const editor = dom.editor;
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

  // Flash editor border softly
  dom.editorShell.classList.remove("flash-insert");
  // Force reflow so rapid clicks replay the animation
  void dom.editorShell.offsetWidth;
  dom.editorShell.classList.add("flash-insert");
}

function syncJsonAndTests() {
  dom.languageJsonView.textContent = JSON.stringify(state.activeIR, null, 2);
  refreshTestsSummary();
}

function refreshWarningsAndDerivedViews() {
  const warnings = computeRuleWarnings(state.activeIR);
  for (let i = 0; i < (state.activeIR.rules || []).length; i++) {
    updateCardDerivedUI(i, warnings[i]);
  }

  // Update accordion warning dots
  for (const group of ACCORDION_GROUPS) {
    if (!group.actions) continue;
    const dot = dom.rulesAccordions.querySelector(`[data-warn-dot="${group.id}"]`);
    if (!dot) continue;
    const hasWarn = (state.activeIR.rules || []).some(
      (r, idx) => group.actions.includes(r.action) && warnings[idx].length > 0
    );
    dot.hidden = !hasWarn;
  }

  renderCheatSheet();
  syncJsonAndTests();
}

function renderRulesPanel() {
  syncQuickStyleBar();
  cardRefs.clear();

  const rules = state.activeIR.rules || [];
  const warnings = computeRuleWarnings(state.activeIR);
  dom.rulesAccordions.innerHTML = "";

  for (const group of ACCORDION_GROUPS) {
    const details = document.createElement("details");
    details.className = "rule-accordion";
    details.dataset.groupId = group.id;
    details.open = state.openAccordions.has(group.id);
    details.addEventListener("toggle", () => {
      if (details.open) {
        state.openAccordions.add(group.id);
      } else {
        state.openAccordions.delete(group.id);
      }
    });

    const summary = document.createElement("summary");
    summary.className = "rule-accordion-summary";

    const left = el("span", "accordion-title-wrap");
    left.appendChild(createChevronSvg());
    left.appendChild(el("span", "accordion-title", group.label));

    const right = el("span", "accordion-right");
    const matching = group.actions
      ? rules
          .map((rule, idx) => ({ rule, idx }))
          .filter((entry) => group.actions.includes(entry.rule.action))
      : [];

    if (group.actions) {
      const warnDot = el("span", "accordion-warn-dot");
      warnDot.dataset.warnDot = group.id;
      warnDot.title = "Check rule warnings inside";
      warnDot.hidden = !matching.some((entry) => warnings[entry.idx].length > 0);
      right.appendChild(warnDot);
      right.appendChild(el("span", "accordion-count", String(matching.length)));
    } else if (group.isOperators) {
      right.appendChild(el("span", "accordion-count", String(VALID_OPERATORS.length)));
    }

    summary.append(left, right);
    details.appendChild(summary);

    const body = el("div", "accordion-body");

    if (group.isOperators) {
      body.appendChild(buildOperatorsGrid());
    } else if (group.isMacros) {
      if (matching.length === 0) {
        body.appendChild(
          el("p", "accordion-empty", "Create your own words or shorthand commands that trigger existing rules.")
        );
      } else {
        for (const { rule, idx } of matching) {
          body.appendChild(buildRuleCard(rule, idx, warnings[idx]));
        }
      }
      body.appendChild(buildMacroCreatorSection());
    } else {
      if (matching.length === 0) {
        body.appendChild(el("p", "accordion-empty", "No rules in this category for the current preset."));
      } else {
        for (const { rule, idx } of matching) {
          body.appendChild(buildRuleCard(rule, idx, warnings[idx]));
        }
      }
    }

    details.appendChild(body);
    dom.rulesAccordions.appendChild(details);
  }

  renderCheatSheet();
  syncJsonAndTests();
}

// ==================== Preset / Scratch / Import Loading ====================
function loadPreset(presetId, { autoRun = false, save = false } = {}) {
  const preset = PRESETS[presetId];
  if (!preset) return;

  state.presetId = presetId;
  state.activeIR = cloneIR(preset.ir);
  state.errorLine = null;
  state.macroFormOpen = false;
  dom.presetSelect.value = presetId;
  dom.langNameInput.value = state.activeIR.meta.name;
  dom.editor.value = state.activeIR.starterCode || "";

  renderRulesPanel();
  clearResults();
  updateEditorChrome();
  resetTestsPanel();

  setResultMode(presetId === "mini-game-script" ? "both" : "output");

  if (autoRun) {
    runCurrentProgram();
  } else {
    setStatus("Ready", "ready");
  }

  if (save) scheduleSave();
}

function loadScratchIR({ save = false } = {}) {
  state.presetId = "scratch";
  state.activeIR = cloneIR(BLANK_IR);
  state.errorLine = null;
  state.macroFormOpen = false;
  dom.presetSelect.value = "scratch";
  dom.langNameInput.value = state.activeIR.meta.name;
  dom.editor.value = state.activeIR.starterCode || "";

  renderRulesPanel();
  clearResults();
  updateEditorChrome();
  resetTestsPanel();
  setStatus("Ready", "ready");

  if (save) scheduleSave();
}

function importLangpackText(jsonText, fileName = "file") {
  const parsed = parseLangpack(jsonText);
  if (!parsed.ok) {
    renderErrorCard({
      title: `Couldn't import ${fileName}`,
      message: parsed.error || "The file doesn't look like a valid .langpack.json language pack.",
      suggestion: "Make sure you're importing a file exported from langbuildX.",
    });
    setStatus("Import failed", "error");
    return;
  }

  state.presetId = "scratch";
  state.activeIR = cloneIR(parsed.ir);
  state.errorLine = null;
  state.macroFormOpen = false;
  dom.presetSelect.value = "scratch";
  dom.langNameInput.value = state.activeIR.meta.name || "Imported Language";
  dom.editor.value = parsed.sampleCode || state.activeIR.starterCode || "";

  renderRulesPanel();
  clearResults();
  updateEditorChrome();
  resetTestsPanel();
  scheduleSave();
  setStatus(`Imported ${state.activeIR.meta.name}`, "ok");
}

// ==================== Save / Export Dropdown & Drag-and-Drop ====================
function setupSaveExportDropdown() {
  const isOpen = () => !dom.saveExportDropdown.hidden;

  const setOpen = (open, focusFirst = false) => {
    dom.saveExportDropdown.hidden = !open;
    dom.saveExportBtn.setAttribute("aria-expanded", String(open));
    if (open && focusFirst) {
      const firstItem = dom.saveExportDropdown.querySelector("[role='menuitem']");
      if (firstItem) firstItem.focus();
    }
  };

  dom.saveExportBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(!isOpen());
  });

  dom.saveExportBtn.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true, true);
    }
  });

  dom.saveExportDropdown.addEventListener("keydown", (e) => {
    const items = Array.from(dom.saveExportDropdown.querySelectorAll("[role='menuitem']"));
    const idx = items.indexOf(document.activeElement);
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      dom.saveExportBtn.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(idx + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    }
  });

  document.addEventListener("click", (e) => {
    if (isOpen() && !dom.saveExportWrap.contains(e.target)) {
      setOpen(false);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen()) {
      setOpen(false);
      dom.saveExportBtn.focus();
    }
  });

  dom.exportLangpackBtn.addEventListener("click", () => {
    setOpen(false);
    exportLangpack(state.activeIR, dom.editor.value);
    setStatus("Exported .langpack.json", "ok");
  });

  dom.importLangpackBtn.addEventListener("click", async () => {
    setOpen(false);
    if (isNative) {
      try {
        const picked = await openFile({
          name: "langbuildX Language Pack",
          extensions: ["json"],
        });
        if (!picked) return;
        importLangpackText(picked.content, picked.name || "language.langpack.json");
      } catch {
        renderErrorCard({
          title: "Couldn't open language pack",
          message: "Unable to read the selected file.",
          suggestion: "Try selecting the .langpack.json file again.",
        });
        setStatus("Import failed", "error");
      }
      return;
    }
    dom.importLangpackInput.value = "";
    dom.importLangpackInput.click();
  });

  dom.importLangpackInput.addEventListener("change", () => {
    const file = dom.importLangpackInput.files?.[0];
    if (!file) return;
    file.text().then(
      (text) => importLangpackText(text, file.name),
      () => {
        renderErrorCard({
          title: `Couldn't read ${file.name}`,
          message: "Unable to read the selected file.",
          suggestion: "Try selecting the .langpack.json file again.",
        });
        setStatus("Import failed", "error");
      }
    );
  });

  dom.exportHtmlBtn.addEventListener("click", () => {
    setOpen(false);
    const compiled = compile(dom.editor.value, state.activeIR);
    if (!compiled.ok) {
      state.errorLine = compiled.error.line;
      updateEditorChrome();
      renderErrorCard({
        title: `Fix line ${compiled.error.line} before exporting`,
        message: compiled.error.message,
        suggestion: compiled.error.suggestion || "Fix the issue and press Run, then try exporting again.",
      });
      setStatus(`Check line ${compiled.error.line}`, "error");
      return;
    }
    exportStandaloneHTML({
      ir: state.activeIR,
      code: dom.editor.value,
      compiledJs: compiled.code,
    });
    setStatus("Downloaded runnable app", "ok");
  });

  if (dom.resetDemoBtn && dom.resetConfirmDialog) {
    dom.resetDemoBtn.addEventListener("click", () => {
      setOpen(false);
      if (!dom.resetConfirmDialog.open) {
        dom.resetConfirmDialog.showModal();
      }
    });
  }
}

function setupDragAndDropImport() {
  let dragDepth = 0;

  const hasFiles = (e) =>
    e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");

  dom.workspace.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth += 1;
    dom.dropZoneOverlay.hidden = false;
  });

  dom.workspace.addEventListener("dragover", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });

  dom.workspace.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dom.dropZoneOverlay.hidden = true;
    }
  });

  dom.workspace.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    dom.dropZoneOverlay.hidden = true;

    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    file.text().then(
      (text) => importLangpackText(text, file.name),
      () => {
        renderErrorCard({
          title: `Couldn't read ${file.name}`,
          message: "Unable to read the dropped file.",
          suggestion: "Drop a valid .langpack.json file exported from langbuildX.",
        });
        setStatus("Import failed", "error");
      }
    );
  });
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
    scheduleSave();
  });

  dom.editor.addEventListener("scroll", syncEditorScroll);
  dom.editor.addEventListener("click", updateEditorChrome);
  dom.editor.addEventListener("keyup", (e) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(e.key)) {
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
      suggestion: "Check the highlighted rule cards or select a starter preset to reset.",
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

  if (result.commands.length > 0 && dom.resultBody.dataset.mode === "output") {
    setResultMode("both");
  }

  const msLabel = result.durationMs < 1 ? "<1ms" : `${result.durationMs}ms`;
  setStatus(`Ran in ${msLabel}`, "ok");
}

// ==================== Auto-Tests ====================
function refreshTestsSummary() {
  const total = (state.activeIR.tests || []).length;
  const hasResults = dom.testsResults.children.length > 0;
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

function resetTestsPanel() {
  dom.testsResults.innerHTML = "";
  refreshTestsSummary();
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

// ==================== Phase 3: Engine Settings Slide-Over Drawer ====================
const ENGINE_STATUS_LABELS = {
  offline: "Offline",
  connected: "Connected",
  unreachable: "Unreachable",
};

function setEngineStatus(status) {
  const safeStatus = ENGINE_STATUS_LABELS[status] ? status : "offline";
  state.engine.status = safeStatus;
  if (dom.engineStatusDot) {
    dom.engineStatusDot.dataset.status = safeStatus;
  }
  if (dom.engineStatusPill) {
    dom.engineStatusPill.dataset.status = safeStatus;
    dom.engineStatusPill.textContent = ENGINE_STATUS_LABELS[safeStatus];
  }
}

function persistEngineConfig() {
  saveEngineConfig({
    presetId: state.engine.presetId,
    baseUrl: state.engine.baseUrl,
    modelId: state.engine.modelId,
    apiKey: state.engine.apiKey,
    rememberKey: state.engine.rememberKey,
  });
  syncAiConnectionState();
}

function copyTextWithFeedback(text, buttonEl) {
  const markCopied = () => {
    if (!buttonEl) return;
    const prev = buttonEl.textContent;
    buttonEl.textContent = "Copied!";
    buttonEl.disabled = true;
    setTimeout(() => {
      buttonEl.textContent = prev || "Copy";
      buttonEl.disabled = false;
    }, 1500);
  };

  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    navigator.clipboard.writeText(text).then(markCopied, () => {
      fallbackCopy(text);
      markCopied();
    });
  } else {
    fallbackCopy(text);
    markCopied();
  }
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
  } catch {
    // Ignore copy failures in restricted contexts
  }
  document.body.removeChild(ta);
}

function extractCommandFromHint(hint = "") {
  if (!hint) return "";
  if (hint.includes("OLLAMA_ORIGINS=* ollama serve")) {
    return "OLLAMA_ORIGINS=* ollama serve";
  }
  return "";
}

function buildCommandCard({ label, code, muted = false, copyLabel = "Copy" }) {
  const card = el("div", `engine-cmd-card${muted ? " is-muted" : ""}`);
  const head = el("div", "engine-cmd-head");
  head.appendChild(el("span", "engine-cmd-label", label));

  if (code) {
    const copyBtn = el("button", "engine-copy-btn", copyLabel);
    copyBtn.type = "button";
    copyBtn.addEventListener("click", () => copyTextWithFeedback(code, copyBtn));
    head.appendChild(copyBtn);
  }

  card.appendChild(head);
  const pre = el("pre", "engine-cmd-code", code || "Not applicable for local .gguf file paths.");
  card.appendChild(pre);
  return card;
}

function renderEngineResult({ kind = "loading", title = "", message = "", hint = "", command = "" } = {}) {
  if (!dom.engineResultBox) return;
  dom.engineResultBox.hidden = false;
  dom.engineResultBox.dataset.kind = kind;
  dom.engineResultBox.innerHTML = "";

  const isCorsTip = (text) => /OLLAMA_ORIGINS|\bCORS\b/i.test(String(text || ""));
  const nativeHint = "Make sure Ollama or llama-server is running locally on that port.";

  let displayMessage = message;
  let displayHint = hint;
  let cmdText = command || extractCommandFromHint(hint);

  if (isNative) {
    if (isCorsTip(displayMessage)) {
      displayMessage = nativeHint;
    }
    if (isCorsTip(displayHint)) {
      displayHint = nativeHint;
    }
    if (isCorsTip(cmdText)) {
      cmdText = "";
    }
  }

  if (title) {
    dom.engineResultBox.appendChild(el("p", "engine-result-title", title));
  }
  if (displayMessage) {
    dom.engineResultBox.appendChild(el("p", "engine-result-msg", displayMessage));
  }
  if (displayHint && (!isNative || displayHint !== displayMessage)) {
    dom.engineResultBox.appendChild(el("p", "engine-result-tip", displayHint));
  }

  if (cmdText) {
    dom.engineResultBox.appendChild(
      buildCommandCard({ label: "Quick Fix Command", code: cmdText })
    );
  }
}

function populateModelsDatalist(models = []) {
  if (!dom.engineModelsDatalist) return;
  dom.engineModelsDatalist.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (const m of models) {
    const id = typeof m === "string" ? m : m?.id;
    if (!id) continue;
    const opt = document.createElement("option");
    opt.value = id;
    frag.appendChild(opt);
  }
  dom.engineModelsDatalist.appendChild(frag);
}

function syncPresetHighlights() {
  if (!dom.enginePresets) return;
  const currentUrl = (state.engine.baseUrl || "").trim().replace(/\/+$/, "");
  for (const btn of dom.enginePresets.querySelectorAll(".engine-preset-pill")) {
    const isMatch =
      btn.dataset.presetId === state.engine.presetId ||
      (currentUrl && btn.dataset.baseUrl === currentUrl);
    btn.classList.toggle("is-active", Boolean(isMatch));
    btn.setAttribute("aria-pressed", String(Boolean(isMatch)));
  }
}

function setEngineTab(tabId) {
  for (const tab of dom.engineTabs) {
    tab.setAttribute("aria-selected", String(tab.dataset.engineTab === tabId));
  }
  for (const [key, panel] of Object.entries(dom.enginePanels)) {
    if (panel) panel.hidden = key !== tabId;
  }
}

function renderLocalWeightCommands() {
  if (!dom.engineLocalCommands || !dom.engineHfInput) return;
  const cmds = buildLocalWeightCommands(dom.engineHfInput.value);
  dom.engineLocalCommands.innerHTML = "";

  dom.engineLocalCommands.appendChild(
    buildCommandCard({
      label: cmds.mode === "local" ? "llama-server (Local GGUF)" : "llama-server (Hugging Face)",
      code: cmds.llamaServerCmd,
    })
  );

  if (cmds.mode === "hf" && cmds.ollamaCmd) {
    dom.engineLocalCommands.appendChild(
      buildCommandCard({
        label: "Ollama (Hugging Face)",
        code: cmds.ollamaCmd,
      })
    );
  } else {
    dom.engineLocalCommands.appendChild(
      buildCommandCard({
        label: "Ollama (Hugging Face)",
        code: "",
        muted: true,
      })
    );
  }
}

async function handleEngineFetchModels() {
  if (!dom.engineFetchModelsBtn) return;
  const baseUrl = dom.engineUrlInput.value.trim();
  const apiKey = dom.engineKeyInput.value;
  state.engine.baseUrl = baseUrl;
  state.engine.apiKey = apiKey;
  persistEngineConfig();

  dom.engineFetchModelsBtn.disabled = true;
  renderEngineResult({
    kind: "loading",
    title: "Fetching models…",
    message: `Querying ${baseUrl || "server"}/models`,
  });

  try {
    const res = await fetchModels({ baseUrl, apiKey });
    if (res.ok) {
      populateModelsDatalist(res.models);
      if (!dom.engineModelInput.value.trim() && res.models.length > 0) {
        dom.engineModelInput.value = res.models[0].id;
        state.engine.modelId = res.models[0].id;
        persistEngineConfig();
      }
      setEngineStatus("connected");
      renderEngineResult({
        kind: "success",
        title: `Models loaded (${res.latencyMs} ms)`,
        message: `Found ${res.models.length} model${res.models.length === 1 ? "" : "s"}. Click the Model ID box to pick one.`,
      });
    } else {
      setEngineStatus("unreachable");
      renderEngineResult({
        kind: "error",
        title: res.error || "Could not fetch models",
        message: res.hint || "Check the Server URL and make sure the server is running.",
        hint: res.hint,
      });
    }
  } finally {
    dom.engineFetchModelsBtn.disabled = false;
  }
}

async function handleEngineTestConnection() {
  if (!dom.engineTestBtn) return;
  const baseUrl = dom.engineUrlInput.value.trim();
  const apiKey = dom.engineKeyInput.value;
  state.engine.baseUrl = baseUrl;
  state.engine.apiKey = apiKey;
  persistEngineConfig();

  dom.engineTestBtn.disabled = true;
  renderEngineResult({
    kind: "loading",
    title: "Testing connection…",
    message: `Checking ${baseUrl || "server"}`,
  });

  try {
    const res = await testConnection({ baseUrl, apiKey });
    if (res.ok) {
      populateModelsDatalist(res.models);
      if (!dom.engineModelInput.value.trim() && res.models.length > 0) {
        dom.engineModelInput.value = res.models[0].id;
        state.engine.modelId = res.models[0].id;
        persistEngineConfig();
      }
      setEngineStatus("connected");
      renderEngineResult({
        kind: "success",
        title: `Connected · ${res.latencyMs} ms`,
        message: res.message,
      });
    } else {
      setEngineStatus("unreachable");
      renderEngineResult({
        kind: "error",
        title: `Unreachable (${res.message})`,
        message:
          res.hint ||
          (isNative
            ? "Make sure Ollama or llama-server is running locally on that port."
            : "Check the Server URL, API key, or CORS settings."),
        hint: res.hint,
      });
    }
  } finally {
    dom.engineTestBtn.disabled = false;
  }
}

async function handleEnginePingChat() {
  if (!dom.enginePingChatBtn) return;
  const baseUrl = dom.engineUrlInput.value.trim();
  const apiKey = dom.engineKeyInput.value;
  const modelId = dom.engineModelInput.value.trim();
  state.engine.baseUrl = baseUrl;
  state.engine.apiKey = apiKey;
  state.engine.modelId = modelId;
  persistEngineConfig();

  dom.enginePingChatBtn.disabled = true;
  renderEngineResult({
    kind: "loading",
    title: "Pinging chat endpoint…",
    message: `Sending minimal probe to ${baseUrl || "server"}/chat/completions`,
  });

  try {
    const res = await pingChat({ baseUrl, apiKey, modelId });
    if (res.ok) {
      setEngineStatus("connected");
      renderEngineResult({
        kind: "success",
        title: `Chat Ready · ${res.latencyMs} ms`,
        message: res.message,
      });
    } else {
      setEngineStatus("unreachable");
      renderEngineResult({
        kind: "error",
        title: `Ping Chat failed (${res.message})`,
        message: res.hint || "Verify the Server URL, model ID, and API key.",
        hint: res.hint,
      });
    }
  } finally {
    dom.enginePingChatBtn.disabled = false;
  }
}

function setupEngineDrawer() {
  if (!dom.engineDrawer || !dom.engineBtn) return;

  if (dom.engineNativeBadge) {
    dom.engineNativeBadge.hidden = !isNative;
    if (isNative) {
      dom.engineNativeBadge.dataset.platform = platform;
    }
  }

  // Render Quick Preset pills from AI_PRESETS
  dom.enginePresets.innerHTML = "";
  for (const preset of AI_PRESETS) {
    const pill = el("button", "engine-preset-pill", preset.label);
    pill.type = "button";
    pill.dataset.presetId = preset.id;
    pill.dataset.baseUrl = preset.baseUrl;
    pill.title = preset.note || preset.baseUrl;
    pill.addEventListener("click", () => {
      state.engine.presetId = preset.id;
      state.engine.baseUrl = preset.baseUrl;
      dom.engineUrlInput.value = preset.baseUrl;
      syncPresetHighlights();
      persistEngineConfig();
    });
    dom.enginePresets.appendChild(pill);
  }

  // Restore saved config on boot (never auto-fetch, never auto-open drawer)
  const savedCfg = loadEngineConfig();
  state.engine.presetId = savedCfg.presetId || "";
  state.engine.baseUrl = savedCfg.baseUrl || "";
  state.engine.modelId = savedCfg.modelId || "";
  state.engine.apiKey = savedCfg.apiKey || "";
  state.engine.rememberKey = Boolean(savedCfg.rememberKey);

  dom.engineUrlInput.value = state.engine.baseUrl;
  dom.engineModelInput.value = state.engine.modelId;
  dom.engineKeyInput.value = state.engine.apiKey;
  dom.engineRememberKey.checked = state.engine.rememberKey;
  syncPresetHighlights();
  setEngineStatus("offline");

  // Open / close drawer
  dom.engineBtn.addEventListener("click", () => {
    if (!dom.engineDrawer.open) {
      dom.engineDrawer.showModal();
    }
  });

  dom.engineCloseBtn.addEventListener("click", () => {
    dom.engineDrawer.close();
  });

  // Fallback for browsers without <dialog closedby="any">
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dom.engineDrawer.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutside(e, dom.engineDrawer);
    });
    dom.engineDrawer.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e, dom.engineDrawer)) {
        dom.engineDrawer.close();
      }
    });
  }

  dom.engineDrawer.addEventListener("close", () => {
    dom.engineDrawer.returnValue = "";
  });

  // Accessible tabs with ArrowLeft/ArrowRight navigation
  dom.engineTabs.forEach((tab, idx) => {
    tab.addEventListener("click", () => setEngineTab(tab.dataset.engineTab));
    tab.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const nextIdx =
          (idx + (e.key === "ArrowRight" ? 1 : -1) + dom.engineTabs.length) % dom.engineTabs.length;
        const nextTab = dom.engineTabs[nextIdx];
        setEngineTab(nextTab.dataset.engineTab);
        nextTab.focus();
      }
    });
  });

  // Auto-save bindings
  dom.engineUrlInput.addEventListener("input", () => {
    const val = dom.engineUrlInput.value;
    state.engine.baseUrl = val;
    const matched = AI_PRESETS.find((p) => p.baseUrl === val.trim().replace(/\/+$/, ""));
    state.engine.presetId = matched ? matched.id : "";
    syncPresetHighlights();
    persistEngineConfig();
  });

  dom.engineModelInput.addEventListener("input", () => {
    state.engine.modelId = dom.engineModelInput.value;
    persistEngineConfig();
  });

  dom.engineKeyInput.addEventListener("input", () => {
    state.engine.apiKey = dom.engineKeyInput.value;
    persistEngineConfig();
  });

  dom.engineRememberKey.addEventListener("change", () => {
    state.engine.rememberKey = dom.engineRememberKey.checked;
    persistEngineConfig();
  });

  // API Key show/hide eye toggle
  dom.engineKeyToggle.addEventListener("click", () => {
    const showing = dom.engineKeyInput.type === "text";
    dom.engineKeyInput.type = showing ? "password" : "text";
    dom.engineKeyToggle.setAttribute("aria-pressed", String(!showing));
    dom.engineKeyToggle.setAttribute("aria-label", showing ? "Show API key" : "Hide API key");
    const openIcon = dom.engineKeyToggle.querySelector(".icon-eye-open");
    const closedIcon = dom.engineKeyToggle.querySelector(".icon-eye-closed");
    if (openIcon) openIcon.hidden = !showing;
    if (closedIcon) closedIcon.hidden = showing;
  });

  // Action buttons
  dom.engineFetchModelsBtn.addEventListener("click", handleEngineFetchModels);
  dom.engineTestBtn.addEventListener("click", handleEngineTestConnection);
  dom.enginePingChatBtn.addEventListener("click", handleEnginePingChat);

  // Tab 2: Run Local Weights
  renderLocalWeightCommands();
  dom.engineHfInput.addEventListener("input", renderLocalWeightCommands);

  dom.engineConnect8080Btn.addEventListener("click", () => {
    const targetUrl = "http://127.0.0.1:8080/v1";
    setEngineTab("link");
    state.engine.presetId = "llama-server";
    state.engine.baseUrl = targetUrl;
    dom.engineUrlInput.value = targetUrl;
    syncPresetHighlights();
    persistEngineConfig();
    handleEngineTestConnection();
  });
}

// ==================== Phase 4: AI Architect Panel, Undo Bar & Reset Demo ====================
function isAiEngineConfigured() {
  return Boolean(
    state.engine.baseUrl &&
    state.engine.baseUrl.trim() &&
    state.engine.modelId &&
    state.engine.modelId.trim()
  );
}

function syncAiConnectionState() {
  if (!dom.aiEmptyState || !dom.aiConnectedState) return;
  const connected = isAiEngineConfigured();
  dom.aiEmptyState.hidden = connected;
  dom.aiConnectedState.hidden = !connected;
}

function switchMobilePane(target) {
  dom.workspace.dataset.activePane = target;
  for (const t of dom.mobileTabs) {
    t.setAttribute("aria-selected", String(t.dataset.pane === target));
  }
}

function setAiPanelOpen(open) {
  if (!dom.aiPanel || !dom.aiArchitectBtn) return;
  state.ai.open = Boolean(open);
  dom.aiPanel.dataset.open = String(state.ai.open);
  dom.aiPanel.inert = !state.ai.open;
  dom.aiArchitectBtn.setAttribute("aria-expanded", String(state.ai.open));

  if (state.ai.open) {
    syncAiConnectionState();
    if (window.matchMedia && window.matchMedia("(max-width: 960px)").matches) {
      switchMobilePane("output");
    }
    if (isAiEngineConfigured() && dom.aiPromptInput && !dom.aiPromptInput.disabled) {
      requestAnimationFrame(() => dom.aiPromptInput.focus());
    }
  }
}

function toggleAiPanel() {
  setAiPanelOpen(!state.ai.open);
}

function setAiRunningUI(running) {
  state.ai.running = Boolean(running);
  if (dom.aiSubmitBtn) dom.aiSubmitBtn.disabled = state.ai.running;
  if (dom.aiPromptInput) dom.aiPromptInput.disabled = state.ai.running;
  if (dom.aiCancelBtn) dom.aiCancelBtn.hidden = !state.ai.running;
}

function resetAiStepTracker() {
  if (!dom.aiStepTracker) return;
  dom.aiStepTracker.hidden = true;
  for (const pill of dom.aiStepPills) {
    delete pill.dataset.state;
  }
  if (dom.aiRetryPill) {
    dom.aiRetryPill.hidden = true;
    dom.aiRetryPill.textContent = `Fixing issue (1/${MAX_REPAIR_RETRIES})`;
  }
}

function updateAiStepTracker(step) {
  if (!dom.aiStepTracker || !step) return;
  dom.aiStepTracker.hidden = false;

  const order = ["drafting", "validating", "testing", "ready"];
  const { stage, attempt = 1, maxRetries = MAX_REPAIR_RETRIES } = step;

  let activeIdx = order.indexOf(stage);
  if (stage === "repairing") {
    activeIdx = 0; // Highlight drafting while repairing
    if (dom.aiRetryPill) {
      const retryNo = Math.max(1, Math.min(maxRetries, attempt - 1));
      dom.aiRetryPill.hidden = false;
      dom.aiRetryPill.textContent = `Fixing issue (${retryNo}/${maxRetries})`;
    }
  } else if (stage === "ready") {
    activeIdx = order.length; // Mark all 4 steps done
    if (dom.aiRetryPill) dom.aiRetryPill.hidden = true;
  } else if (stage === "failed") {
    activeIdx = -1;
  }

  dom.aiStepPills.forEach((pill) => {
    const idx = order.indexOf(pill.dataset.step);
    if (stage === "ready") {
      pill.dataset.state = "done";
    } else if (activeIdx >= 0 && idx < activeIdx) {
      pill.dataset.state = "done";
    } else if (activeIdx >= 0 && idx === activeIdx) {
      pill.dataset.state = "active";
    } else {
      delete pill.dataset.state;
    }
  });
}

function hideAiPreview() {
  state.ai.pendingProposal = null;
  if (dom.aiPreviewCard) dom.aiPreviewCard.hidden = true;
}

function hideAiError() {
  if (dom.aiErrorCard) dom.aiErrorCard.hidden = true;
  if (dom.aiErrorDetailsWrap) {
    dom.aiErrorDetailsWrap.open = false;
    dom.aiErrorDetailsWrap.hidden = true;
  }
  if (dom.aiErrorDetails) dom.aiErrorDetails.textContent = "";
}

function showAiError(message, details = "") {
  hideAiPreview();
  if (!dom.aiErrorCard) return;
  dom.aiErrorMessage.textContent = message || "Something went wrong while updating the language.";
  const cleanDetails = String(details || "").trim();
  if (cleanDetails && dom.aiErrorDetailsWrap && dom.aiErrorDetails) {
    dom.aiErrorDetails.textContent = cleanDetails;
    dom.aiErrorDetailsWrap.hidden = false;
    dom.aiErrorDetailsWrap.open = false;
  } else if (dom.aiErrorDetailsWrap) {
    dom.aiErrorDetailsWrap.hidden = true;
  }
  dom.aiErrorCard.hidden = false;
}

function appendDiffRow(container, kind, badgeText, text) {
  const row = el("div", "ai-diff-row");
  const badge = el("span", "ai-diff-badge", badgeText);
  badge.dataset.kind = kind;
  const label = el("span", "ai-diff-text", text);
  row.append(badge, label);
  container.appendChild(row);
}

function showAiPreview(result) {
  hideAiError();
  state.ai.pendingProposal = result;
  if (!dom.aiPreviewCard) return;

  dom.aiPreviewExplanation.textContent = result.explanation || "Language rules updated.";

  const passed = result.testResults?.passed ?? 0;
  const total = result.testResults?.total ?? 0;
  dom.aiPreviewTestsBadge.textContent = `Tests: ${passed}/${total} passed`;
  dom.aiPreviewTestsBadge.dataset.ok = String(passed === total);

  dom.aiPreviewDiff.innerHTML = "";
  const diff = result.diff || { added: [], updated: [], removed: [], metaChanged: [] };
  let count = 0;

  for (const item of diff.added || []) {
    appendDiffRow(dom.aiPreviewDiff, "added", "+ Added", `${item.action}: ${item.pattern}`);
    count += 1;
  }
  for (const item of diff.updated || []) {
    const text = item.prevPattern && item.prevPattern !== item.pattern
      ? `${item.action}: ${item.prevPattern} → ${item.pattern}`
      : `${item.action}: ${item.pattern}`;
    appendDiffRow(dom.aiPreviewDiff, "updated", "~ Updated", text);
    count += 1;
  }
  for (const item of diff.removed || []) {
    appendDiffRow(dom.aiPreviewDiff, "removed", "- Removed", `${item.action}: ${item.pattern}`);
    count += 1;
  }
  for (const entry of diff.metaChanged || []) {
    appendDiffRow(dom.aiPreviewDiff, "meta", "Meta", entry);
    count += 1;
  }

  if (count === 0) {
    appendDiffRow(dom.aiPreviewDiff, "meta", "Info", "Sample program or metadata updated (no rule pattern changes).");
  }

  dom.aiPreviewCard.hidden = false;
}

function applyAiProposal() {
  const proposal = state.ai.pendingProposal;
  if (!proposal || !proposal.updatedIR) return;

  // Save deep-cloned snapshot before mutating state
  state.ai.undoSnapshot = createUndoSnapshot(state.activeIR, dom.editor.value, state.presetId);

  state.activeIR = cloneIR(proposal.updatedIR);
  state.errorLine = null;
  state.macroFormOpen = false;

  if (dom.langNameInput) {
    dom.langNameInput.value = state.activeIR.meta?.name || "Custom Language";
  }
  if (typeof proposal.sampleProgram === "string") {
    dom.editor.value = proposal.sampleProgram;
  }

  renderRulesPanel();
  updateEditorChrome();
  resetTestsPanel();
  hideAiPreview();
  hideAiError();
  runCurrentProgram();
  scheduleSave();

  if (dom.aiUndoBar) {
    dom.aiUndoBar.hidden = false;
  }
  setStatus("AI changes applied", "ok");
}

function undoLastAiChange() {
  const snap = state.ai.undoSnapshot;
  if (!snap || !snap.ir) return;

  state.activeIR = cloneIR(snap.ir);
  state.presetId = snap.presetId && (PRESETS[snap.presetId] || snap.presetId === "scratch")
    ? snap.presetId
    : "scratch";
  state.errorLine = null;
  state.macroFormOpen = false;

  dom.presetSelect.value = state.presetId;
  dom.langNameInput.value = state.activeIR.meta?.name || "Untitled Language";
  dom.editor.value = snap.code ?? "";

  renderRulesPanel();
  updateEditorChrome();
  resetTestsPanel();
  runCurrentProgram();
  scheduleSave();

  state.ai.undoSnapshot = null;
  if (dom.aiUndoBar) dom.aiUndoBar.hidden = true;
  setStatus("Undid AI change", "ready");
}

async function submitAiPrompt(explicitPrompt) {
  if (state.ai.running) return;
  const promptText = String(explicitPrompt ?? dom.aiPromptInput?.value ?? "").trim();
  if (!promptText) {
    dom.aiPromptInput?.focus();
    return;
  }

  if (!isAiEngineConfigured()) {
    syncAiConnectionState();
    return;
  }

  state.ai.lastPrompt = promptText;
  hideAiPreview();
  hideAiError();
  resetAiStepTracker();

  const controller = new AbortController();
  state.ai.abortController = controller;
  setAiRunningUI(true);
  setStatus("AI drafting…", "ready");

  try {
    const result = await runArchitectAgent({
      prompt: promptText,
      currentIR: state.activeIR,
      engineConfig: {
        baseUrl: state.engine.baseUrl,
        apiKey: state.engine.apiKey,
        modelId: state.engine.modelId,
      },
      signal: controller.signal,
      onStep: updateAiStepTracker,
    });

    if (controller.signal.aborted || result.aborted) {
      resetAiStepTracker();
      setStatus("AI cancelled", "ready");
      return;
    }

    if (result.ok) {
      showAiPreview(result);
      setStatus("AI proposal ready", "ok");
    } else {
      showAiError(result.error, result.lastDetails);
      setStatus("AI needs another try", "warn");
    }
  } catch (err) {
    if (controller.signal.aborted || (err && err.name === "AbortError")) {
      resetAiStepTracker();
      setStatus("AI cancelled", "ready");
      return;
    }
    showAiError(
      "Could not complete the request to the AI Engine.",
      err instanceof Error ? err.message : String(err)
    );
    setStatus("AI request failed", "error");
  } finally {
    if (state.ai.abortController === controller) {
      state.ai.abortController = null;
    }
    setAiRunningUI(false);
  }
}

function setupAiArchitectPanel() {
  if (!dom.aiPanel || !dom.aiArchitectBtn) return;

  // Render starter prompt chips from STARTER_PROMPTS
  if (dom.aiStarterChips) {
    dom.aiStarterChips.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (const text of STARTER_PROMPTS) {
      const chip = el("button", "ai-starter-chip", text);
      chip.type = "button";
      chip.addEventListener("click", () => {
        if (dom.aiPromptInput) {
          dom.aiPromptInput.value = text;
          dom.aiPromptInput.focus();
        }
      });
      frag.appendChild(chip);
    }
    dom.aiStarterChips.appendChild(frag);
  }

  dom.aiArchitectBtn.addEventListener("click", toggleAiPanel);
  dom.aiPanelCloseBtn?.addEventListener("click", () => {
    setAiPanelOpen(false);
    dom.aiArchitectBtn.focus();
  });

  dom.aiConnectEngineBtn?.addEventListener("click", () => {
    if (dom.engineDrawer && !dom.engineDrawer.open) {
      dom.engineDrawer.showModal();
    }
  });

  dom.aiSubmitBtn?.addEventListener("click", () => submitAiPrompt());
  dom.aiPromptInput?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      submitAiPrompt();
    }
  });

  dom.aiCancelBtn?.addEventListener("click", () => {
    if (state.ai.abortController) {
      state.ai.abortController.abort();
    }
  });

  dom.aiApplyBtn?.addEventListener("click", applyAiProposal);
  dom.aiDiscardBtn?.addEventListener("click", () => {
    hideAiPreview();
    resetAiStepTracker();
    setStatus("Proposal discarded", "ready");
  });

  dom.aiRetryBtn?.addEventListener("click", () => {
    submitAiPrompt(state.ai.lastPrompt || dom.aiPromptInput?.value || "");
  });

  dom.aiUndoBtn?.addEventListener("click", undoLastAiChange);
  dom.aiUndoDismissBtn?.addEventListener("click", () => {
    if (dom.aiUndoBar) dom.aiUndoBar.hidden = true;
    state.ai.undoSnapshot = null;
  });

  syncAiConnectionState();
}

function setupResetDemo() {
  if (!dom.resetConfirmDialog) return;

  dom.resetCancelBtn?.addEventListener("click", () => {
    dom.resetConfirmDialog.close();
  });

  dom.resetConfirmBtn?.addEventListener("click", () => {
    try {
      debouncedSaver.cancel?.();
    } catch {
      // Ignore if debouncer has no cancel method
    }
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors in restricted contexts
    }

    state.ai.undoSnapshot = null;
    hideAiPreview();
    hideAiError();
    resetAiStepTracker();
    if (dom.aiUndoBar) dom.aiUndoBar.hidden = true;

    dom.resetConfirmDialog.close();
    loadPreset("english-like", { autoRun: true, save: false });
    setStatus("Reset to defaults", "ready");
  });

  // Fallback for browsers without <dialog closedby="any">
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dom.resetConfirmDialog.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutside(e, dom.resetConfirmDialog);
    });
    dom.resetConfirmDialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e, dom.resetConfirmDialog)) {
        dom.resetConfirmDialog.close();
      }
    });
  }

  dom.resetConfirmDialog.addEventListener("close", () => {
    dom.resetConfirmDialog.returnValue = "";
  });
}

// ==================== Boot ====================
function init() {
  if (/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "")) {
    dom.runShortcutHint.textContent = "Cmd+Enter";
    if (dom.aiShortcutHint) dom.aiShortcutHint.textContent = "Cmd+Shift+A";
    if (dom.aiArchitectBtn) dom.aiArchitectBtn.title = "Toggle AI Architect (Cmd+Shift+A)";
  }

  populatePresetSelect();
  setupWelcomeDialog();
  setupEngineDrawer();
  setupResetDemo();
  setupQuickStyleBar();
  setupSaveExportDropdown();
  setupDragAndDropImport();
  setupEditor();
  setupResizeGutters();
  setupMobileTabs();
  setupAiArchitectPanel();

  // Top bar bindings
  dom.presetSelect.addEventListener("change", () => {
    const val = dom.presetSelect.value;
    if (val === "scratch") {
      loadScratchIR({ save: true });
    } else {
      loadPreset(val, { autoRun: true, save: true });
    }
  });

  dom.langNameInput.addEventListener("input", () => {
    state.activeIR.meta.name = dom.langNameInput.value.trim() || "Untitled Language";
    syncJsonAndTests();
    scheduleSave();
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

  // Global keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && document.activeElement !== dom.editor && document.activeElement !== dom.aiPromptInput) {
      e.preventDefault();
      runCurrentProgram();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      toggleAiPanel();
      return;
    }

    if (e.key === "Escape") {
      const anyDialogOpen = Boolean(document.querySelector("dialog[open]"));
      const dropdownOpen = Boolean(dom.saveExportDropdown && !dom.saveExportDropdown.hidden);
      if (!anyDialogOpen && !dropdownOpen && state.ai.open) {
        e.preventDefault();
        setAiPanelOpen(false);
        dom.aiArchitectBtn?.focus();
      }
    }
  });

  // Restore saved workspace if available; otherwise load default preset & show welcome
  const saved = loadWorkspaceState();
  if (saved && saved.activeIR) {
    state.presetId = PRESETS[saved.presetId] ? saved.presetId : "scratch";
    state.activeIR = cloneIR(saved.activeIR);
    dom.presetSelect.value = state.presetId;
    dom.langNameInput.value = state.activeIR.meta.name || "Untitled Language";
    dom.editor.value = saved.code ?? state.activeIR.starterCode ?? "";

    renderRulesPanel();
    clearResults();
    updateEditorChrome();
    resetTestsPanel();
    setResultMode(state.presetId === "mini-game-script" ? "both" : "output");
    setStatus("Restored saved work", "ready");
  } else {
    loadPreset("english-like", { autoRun: false, save: false });
    if (!readHideWelcome()) {
      dom.welcomeDialog.showModal();
    }
  }
}

init();
