/**
 * langbuildX — Visual Rule Builder Panel (Phase 7 / IR v2)
 * Language Purpose / Capabilities chip bar, upgraded Syntax Style controls
 * (indent, end_keyword, braces, section_headers, separators + live preview badge),
 * plain-English <details> accordions for all 40 actions, {slot} pills & Insert chips,
 * live mini-previews, collision/missing-slot warnings, inline custom MACRO builder,
 * operators grid, and adaptive Cheat-Sheet strip.
 */

import { VALID_OPERATORS } from "../ir-schema.js";
import { extractRuleSlots } from "../compiler.js";
import {
  RULE_META as BASE_RULE_META,
  OPERATOR_LABELS,
  getState,
  el,
  emit,
  scheduleSave,
} from "../state.js";

const CAPABILITIES = Object.freeze([
  { id: "logic", label: "Logic" },
  { id: "canvas", label: "Canvas" },
  { id: "story", label: "Story" },
  { id: "data", label: "Data" },
  { id: "music", label: "Music" },
  { id: "rules", label: "Events" },
]);

const RULE_META = Object.freeze({
  ...BASE_RULE_META,
  LIST_NEW: { title: "Create a list", helperSlots: ["name", "items"], requiredGroups: [["name"]] },
  LIST_PUSH: { title: "Add item to list", helperSlots: ["name", "value"], requiredGroups: [["name"], ["value", "expr"]] },
  FUNC_DEF: { title: "Define a function", helperSlots: ["name", "params"], requiredGroups: [["name"]] },
  FUNC_CALL: { title: "Call a function", helperSlots: ["name", "args"], requiredGroups: [["name"]] },
  DRAW_TEXT: { title: "Draw text on canvas", helperSlots: ["text", "x", "y", "color"], requiredGroups: [["text", "value"], ["x"], ["y"]] },
  // Story
  SCENE_DEF: { title: "Define a scene", helperSlots: ["id"], requiredGroups: [["id", "name"]] },
  NARRATION: { title: "Narrate story text", helperSlots: ["text"], requiredGroups: [["text", "value", "message"]] },
  CHOICE: { title: "Player choice", helperSlots: ["label", "target"], requiredGroups: [["label", "text"], ["target"]] },
  GOTO_SCENE: { title: "Jump to scene", helperSlots: ["target"], requiredGroups: [["target", "id"]] },
  SET_FLAG: { title: "Set story flag", helperSlots: ["name", "value"], requiredGroups: [["name"], ["value", "expr"]] },
  IF_FLAG: { title: "If flag is set", helperSlots: ["flag", "label", "target"], requiredGroups: [["flag", "name"]] },
  // Data
  DATA_LOAD: { title: "Load data table", helperSlots: ["name", "cols"], requiredGroups: [["name"]] },
  DATA_ADD_ROW: { title: "Add data row", helperSlots: ["row"], requiredGroups: [["row", "values"]] },
  DATA_FILTER: { title: "Filter rows", helperSlots: ["field", "op", "value"], requiredGroups: [["field"], ["value", "expr"]] },
  DATA_SORT: { title: "Sort rows", helperSlots: ["field", "dir"], requiredGroups: [["field"]] },
  DATA_AGGREGATE: { title: "Summarize column", helperSlots: ["field"], requiredGroups: [["field"]] },
  RENDER_TABLE: { title: "Show table", helperSlots: [], requiredGroups: [] },
  RENDER_BAR_CHART: { title: "Draw bar chart", helperSlots: ["x", "y"], requiredGroups: [["x"], ["y"]] },
  // Music
  SET_TEMPO: { title: "Set tempo (BPM)", helperSlots: ["bpm"], requiredGroups: [["bpm", "value"]] },
  PLAY_NOTE: { title: "Play a note", helperSlots: ["pitch", "beats"], requiredGroups: [["pitch", "note"]] },
  PLAY_CHORD: { title: "Play a chord", helperSlots: ["pitches", "beats"], requiredGroups: [["pitches", "notes"]] },
  PLAY_DRUM: { title: "Play a drum hit", helperSlots: ["kind", "beats"], requiredGroups: [["kind"]] },
  REST: { title: "Rest (silence)", helperSlots: ["beats"], requiredGroups: [["beats", "value"]] },
  LOOP_PATTERN: { title: "Loop music pattern", helperSlots: ["times", "count"], requiredGroups: [] },
  // Events / Rules
  DEFINE_STATE: { title: "Define state", helperSlots: ["name", "value"], requiredGroups: [["name"], ["value", "expr"]] },
  ON_TRIGGER: { title: "On event trigger", helperSlots: ["event", "name", "value", "message"], requiredGroups: [["event"]] },
  EMIT_EVENT: { title: "Emit an event", helperSlots: ["event"], requiredGroups: [["event"]] },
  TRANSITION_STATE: { title: "Transition state", helperSlots: ["name", "value"], requiredGroups: [["name"], ["value", "expr"]] },
  // Custom
  CUSTOM_ACTION: { title: "Custom action", helperSlots: ["value", "name"], requiredGroups: [] },
});

const ACCORDION_GROUPS = Object.freeze([
  { id: "talk", label: "Talk (Output)", domain: "logic", actions: ["PRINT"] },
  { id: "remember", label: "Remember (Variables & Lists)", domain: "logic", actions: ["SET_VAR", "LIST_NEW", "LIST_PUSH"] },
  { id: "decide", label: "Decide (If / Else)", domain: "logic", actions: ["IF", "ELSE"] },
  { id: "repeat", label: "Repeat (Loops)", domain: "logic", actions: ["REPEAT_N", "WHILE"] },
  { id: "functions", label: "Functions", domain: "logic", actions: ["FUNC_DEF", "FUNC_CALL"] },
  { id: "draw", label: "Draw (Canvas)", domain: "canvas", actions: ["CLEAR_CANVAS", "DRAW_CIRCLE", "DRAW_RECT", "DRAW_LINE", "DRAW_TEXT"] },
  { id: "story", label: "Story (Scenes & Choices)", domain: "story", actions: ["SCENE_DEF", "NARRATION", "SET_FLAG", "IF_FLAG", "CHOICE", "GOTO_SCENE"] },
  { id: "data", label: "Data (Tables & Charts)", domain: "data", actions: ["DATA_LOAD", "DATA_ADD_ROW", "DATA_FILTER", "DATA_SORT", "DATA_AGGREGATE", "RENDER_TABLE", "RENDER_BAR_CHART"] },
  { id: "music", label: "Music (Synth & Drums)", domain: "music", actions: ["SET_TEMPO", "PLAY_NOTE", "PLAY_CHORD", "PLAY_DRUM", "REST", "LOOP_PATTERN"] },
  { id: "rules", label: "Events (State & Triggers)", domain: "rules", actions: ["DEFINE_STATE", "ON_TRIGGER", "EMIT_EVENT", "TRANSITION_STATE"] },
  { id: "shortcuts", label: "Custom Actions & Shortcuts", domain: null, actions: ["CUSTOM_ACTION", "MACRO"], isMacros: true },
  { id: "operators", label: "Words & Math (Operators)", domain: "logic", isOperators: true },
]);

const cardRefs = new Map();
const dom = {};

function getCapabilities(ir) {
  const caps = Array.isArray(ir?.capabilities) && ir.capabilities.length > 0 ? ir.capabilities : ["logic"];
  return new Set(caps);
}

function getSyntax(ir) {
  const meta = ir?.meta || {};
  const syn = meta.syntax || {};
  return {
    blockStyle: syn.blockStyle || meta.blockStyle || "indent",
    endKeyword: syn.endKeyword || meta.endKeyword || "end",
    openBlockToken: syn.openBlockToken || "{",
    closeBlockToken: syn.closeBlockToken || "}",
    statementSeparator: syn.statementSeparator || "newline",
  };
}

function ensureSyntax(ir) {
  if (!ir.meta) ir.meta = {};
  const syn = getSyntax(ir);
  ir.meta.syntax = { ...ir.meta.syntax, ...syn };
  ir.meta.blockStyle = syn.blockStyle;
  ir.meta.endKeyword = syn.endKeyword;
  return ir.meta.syntax;
}

function formatBlockStyleBadge(syn) {
  if (syn.blockStyle === "end_keyword") return `end: ${syn.endKeyword}`;
  if (syn.blockStyle === "braces") return `braces ${syn.openBlockToken} ${syn.closeBlockToken}`;
  if (syn.blockStyle === "section_headers") return "sections [ ]";
  return "indent";
}

function buildSyntaxPreviewSnippet(syn) {
  const sep = syn.statementSeparator === "semicolon" ? "; " : syn.statementSeparator === "arrow" ? " -> " : "\n  ";
  if (syn.blockStyle === "end_keyword") {
    return syn.statementSeparator === "newline"
      ? `if x > 0\n  say "hi"\n${syn.endKeyword}`
      : `if x > 0${sep}say "hi" ${syn.endKeyword}`;
  }
  if (syn.blockStyle === "braces") {
    const o = syn.openBlockToken || "{";
    const c = syn.closeBlockToken || "}";
    return syn.statementSeparator === "newline"
      ? `if x > 0 ${o}\n  say "hi"\n${c}`
      : `if x > 0 ${o} x = 1${sep}say x ${c}`;
  }
  if (syn.blockStyle === "section_headers") {
    return `[scene intro]\n  tell "Hello"${syn.statementSeparator === "arrow" ? " -> next" : ""}`;
  }
  if (syn.statementSeparator === "arrow") return `table sales -> filter x > 5 -> chart`;
  if (syn.statementSeparator === "semicolon") return `x = 1; y = 2; say x + y`;
  return `if x > 0\n  say "hi"`;
}

function getSlotKind(slotName) {
  const n = String(slotName).toLowerCase();
  if (["name", "id", "event", "field"].includes(n)) return "name";
  if (["cond", "condition", "flag", "op"].includes(n)) return "cond";
  if (["expr", "value", "message", "text", "count", "times", "bpm", "beats", "label"].includes(n)) return "value";
  return "other";
}

function sampleValueForSlot(slotName, action) {
  const state = getState();
  const n = String(slotName).toLowerCase();
  const gtWord = (state.activeIR.operators && state.activeIR.operators[">"]) || ">";
  if (n === "name") return action === "SCENE_DEF" ? "intro" : "score";
  if (n === "id" || n === "target") return "intro";
  if (n === "flag") return "has_key";
  if (n === "event") return "door_open";
  if (n === "field" || n === "x" && action === "RENDER_BAR_CHART") return "item";
  if (n === "y" && action === "RENDER_BAR_CHART") return "total";
  if (n === "op") return gtWord;
  if (n === "dir") return "desc";
  if (n === "cols") return "item, total";
  if (n === "row") return "apple, 5";
  if (n === "cond" || n === "condition") return `score ${gtWord} 10`;
  if (n === "count" || n === "times") return "3";
  if (n === "bpm") return "120";
  if (n === "pitch") return "C4";
  if (n === "pitches") return "C4,E4,G4";
  if (n === "kind") return "kick";
  if (n === "beats") return "1";
  if (n === "text" || n === "message" || n === "label") return '"Hello!"';
  if (n === "expr" || n === "value") return action === "SET_VAR" || action === "DEFINE_STATE" ? "10" : '"Hello!"';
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

export function generateLivePreview(rule) {
  const pattern = String(rule.pattern || "").trim();
  if (!pattern) return "";
  return pattern.replace(/\{([a-zA-Z_][\w]*)\}/g, (_, slot) =>
    sampleValueForSlot(slot, rule.action)
  );
}

function normalizePattern(pattern) {
  const state = getState();
  const trimmed = String(pattern || "").trim().replace(/\s+/g, " ");
  return state.activeIR.meta?.caseSensitive ? trimmed : trimmed.toLowerCase();
}

function patternShape(pattern) {
  const norm = normalizePattern(pattern);
  const replaced = norm.replace(/\{[a-zA-Z_][\w]*\}/g, "{_}");
  const firstSlotIdx = norm.indexOf("{");
  const prefix = (firstSlotIdx === -1 ? norm : norm.slice(0, firstSlotIdx)).trim();
  return { norm, replaced, prefix };
}

export function computeRuleWarnings(ir) {
  const rules = ir.rules || [];
  const warningsByIndex = rules.map(() => []);
  const shapes = rules.map((r) => patternShape(r.pattern));

  rules.forEach((rule, idx) => {
    const meta = RULE_META[rule.action] || { requiredGroups: [] };
    const trimmed = String(rule.pattern || "").trim();
    if (!trimmed) {
      warningsByIndex[idx].push("Pattern cannot be empty.");
      return;
    }
    const slotSet = new Set(extractRuleSlots(trimmed));
    for (const group of meta.requiredGroups || []) {
      if (!group.some((name) => slotSet.has(name))) {
        const label = group.length === 1 ? `{${group[0]}}` : group.map((g) => `{${g}}`).join(" or ");
        warningsByIndex[idx].push(`Missing required slot: ${label}`);
      }
    }
  });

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

function renderCapabilityChips() {
  if (!dom.capabilityChips) return;
  const state = getState();
  const active = getCapabilities(state.activeIR);
  dom.capabilityChips.innerHTML = "";

  for (const cap of CAPABILITIES) {
    const btn = el("button", "capability-chip", cap.label);
    btn.type = "button";
    const isOn = active.has(cap.id);
    btn.dataset.capability = cap.id;
    btn.setAttribute("aria-pressed", String(isOn));
    btn.addEventListener("click", () => {
      const next = new Set(getCapabilities(state.activeIR));
      if (next.has(cap.id)) {
        if (next.size <= 1) return;
        next.delete(cap.id);
      } else {
        next.add(cap.id);
      }
      state.activeIR.capabilities = Array.from(next);
      emit("capabilities-changed", state.activeIR.capabilities);
      renderRulesPanel();
      scheduleSave();
    });
    dom.capabilityChips.appendChild(btn);
  }
}

export function syncQuickStyleBar() {
  const ir = getState().activeIR;
  const meta = ir.meta || {};
  const syn = getSyntax(ir);

  dom.styleCaseSensitive.checked = Boolean(meta.caseSensitive);
  dom.styleCommentPrefix.value = meta.commentPrefix ?? "";
  dom.styleBlockStyle.value = syn.blockStyle;
  dom.styleEndKeyword.value = syn.endKeyword;
  dom.styleEndKeywordWrap.hidden = syn.blockStyle !== "end_keyword";
  if (dom.styleBracesWrap) dom.styleBracesWrap.hidden = syn.blockStyle !== "braces";
  if (dom.styleOpenToken) dom.styleOpenToken.value = syn.openBlockToken;
  if (dom.styleCloseToken) dom.styleCloseToken.value = syn.closeBlockToken;

  for (const btn of dom.sepBtns || []) {
    btn.setAttribute("aria-pressed", String(btn.dataset.separator === syn.statementSeparator));
  }

  dom.blockStyleBadge.textContent = formatBlockStyleBadge(syn);
  if (dom.syntaxPreviewCode) dom.syntaxPreviewCode.textContent = buildSyntaxPreviewSnippet(syn);
}

function setupQuickStyleBar() {
  const updateSyntax = (patch) => {
    const syn = ensureSyntax(getState().activeIR);
    Object.assign(syn, patch);
    getState().activeIR.meta.blockStyle = syn.blockStyle;
    getState().activeIR.meta.endKeyword = syn.endKeyword;
    syncQuickStyleBar();
    renderCheatSheet();
    emit("ir-meta-changed");
    scheduleSave();
  };

  dom.styleCaseSensitive.addEventListener("change", () => {
    getState().activeIR.meta.caseSensitive = dom.styleCaseSensitive.checked;
    refreshWarningsAndDerivedViews();
    scheduleSave();
  });

  dom.styleCommentPrefix.addEventListener("input", () => {
    getState().activeIR.meta.commentPrefix = dom.styleCommentPrefix.value;
    emit("ir-meta-changed");
    scheduleSave();
  });

  dom.styleBlockStyle.addEventListener("change", () => {
    const next = dom.styleBlockStyle.value;
    const patch = { blockStyle: next };
    if (next === "end_keyword" && !getSyntax(getState().activeIR).endKeyword) patch.endKeyword = "end";
    if (next === "braces") {
      const cur = getSyntax(getState().activeIR);
      patch.openBlockToken = cur.openBlockToken || "{";
      patch.closeBlockToken = cur.closeBlockToken || "}";
    }
    updateSyntax(patch);
  });

  dom.styleEndKeyword.addEventListener("input", () => {
    updateSyntax({ endKeyword: dom.styleEndKeyword.value.trim() || "end" });
  });

  dom.styleOpenToken?.addEventListener("input", () => {
    updateSyntax({ openBlockToken: dom.styleOpenToken.value.trim() || "{" });
  });

  dom.styleCloseToken?.addEventListener("input", () => {
    updateSyntax({ closeBlockToken: dom.styleCloseToken.value.trim() || "}" });
  });

  for (const btn of dom.sepBtns || []) {
    btn.addEventListener("click", () => updateSyntax({ statementSeparator: btn.dataset.separator }));
  }
}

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
  const inserted = `${before.length > 0 && !/\s$/.test(before) ? " " : ""}${text}${after.length > 0 && !/^\s/.test(after) ? " " : ""}`;
  inputEl.value = before + inserted + after;
  const nextPos = start + inserted.length;
  inputEl.focus();
  inputEl.setSelectionRange(nextPos, nextPos);
  inputEl.dispatchEvent(new Event("input", { bubbles: true }));
}

function updateCardDerivedUI(idx, warnings) {
  const refs = cardRefs.get(idx);
  const rule = getState().activeIR.rules[idx];
  if (!refs || !rule) return;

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

  refs.previewCode.textContent = generateLivePreview(rule) || "(empty pattern)";
  refs.warningList.innerHTML = "";
  const list = warnings || [];
  refs.card.classList.toggle("has-warning", list.length > 0);
  for (const msg of list) {
    refs.warningList.appendChild(el("div", "rule-warning-badge", `⚠ ${msg}`));
  }
}

function buildRuleCard(rule, idx, warnings) {
  const state = getState();
  const meta = RULE_META[rule.action] || { title: rule.action, helperSlots: [] };
  const card = el("div", "rule-card");
  card.dataset.ruleIndex = String(idx);

  const head = el("div", "rule-card-head");
  head.appendChild(el("span", "rule-card-title", meta.title));

  const actionsWrap = el("div", "rule-card-actions");
  actionsWrap.appendChild(el("span", "rule-action-pill", rule.action));

  if (rule.action === "MACRO" || rule.action === "CUSTOM_ACTION") {
    const delBtn = el("button", "rule-delete-btn");
    delBtn.type = "button";
    delBtn.title = "Delete custom rule";
    delBtn.setAttribute("aria-label", `Delete ${rule.pattern}`);
    delBtn.appendChild(createTrashSvg());
    delBtn.addEventListener("click", () => {
      state.activeIR.rules.splice(idx, 1);
      emit("ir-rules-mutated");
      renderRulesPanel();
      scheduleSave();
    });
    actionsWrap.appendChild(delBtn);
  }
  head.appendChild(actionsWrap);
  card.appendChild(head);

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

  const slotPills = el("div", "slot-pills");
  card.appendChild(slotPills);

  const helperSlots = [...(meta.helperSlots || [])];
  if ((rule.action === "MACRO" || rule.action === "CUSTOM_ACTION") && rule.template) {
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

  if ((rule.action === "MACRO" || rule.action === "CUSTOM_ACTION") && rule.template) {
    card.appendChild(el("div", "rule-macro-target", `→ triggers: ${rule.template}`));
  }

  const preview = el("div", "rule-preview");
  preview.appendChild(el("span", "rule-preview-label", "Example"));
  const previewCode = el("code", "rule-preview-code");
  preview.appendChild(previewCode);
  card.appendChild(preview);

  const warningList = el("div", "rule-warning-list");
  card.appendChild(warningList);

  cardRefs.set(idx, { card, input, slotPills, previewCode, warningList });
  updateCardDerivedUI(idx, warnings);
  return card;
}

function buildMacroCreatorSection() {
  const state = getState();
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
    slotHint.textContent = slots.length ? `Tip: include ${slots.map((s) => `{${s}}`).join(", ")} in your phrase.` : "Tip: this target rule takes no slots.";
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
  const state = getState();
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
  const state = getState();
  const activeCaps = getCapabilities(state.activeIR);
  const syn = getSyntax(state.activeIR);
  const allowedActions = new Set();
  for (const g of ACCORDION_GROUPS) {
    if (g.actions && (!g.domain || activeCaps.has(g.domain))) {
      for (const a of g.actions) allowedActions.add(a);
    }
  }

  const frag = document.createDocumentFragment();
  for (const rule of state.activeIR.rules || []) {
    if (!allowedActions.has(rule.action)) continue;
    let snippet = generateLivePreview(rule);
    if (!snippet) continue;
    if (syn.statementSeparator === "arrow" && rule.action === "DATA_FILTER") {
      snippet = `-> ${snippet}`;
    }
    const chip = el("button", "cheatsheet-chip", snippet);
    chip.type = "button";
    const meta = RULE_META[rule.action];
    chip.title = `Insert ${meta ? meta.title.toLowerCase() : rule.action}: ${snippet}`;
    chip.addEventListener("click", () => emit("insert-snippet", snippet));
    frag.appendChild(chip);
  }

  if (syn.blockStyle === "end_keyword") {
    const endChip = el("button", "cheatsheet-chip", syn.endKeyword);
    endChip.type = "button";
    endChip.title = `Insert block end keyword: ${syn.endKeyword}`;
    endChip.addEventListener("click", () => emit("insert-snippet", syn.endKeyword));
    frag.appendChild(endChip);
  } else if (syn.blockStyle === "braces") {
    const braceChip = el("button", "cheatsheet-chip", `${syn.openBlockToken} ... ${syn.closeBlockToken}`);
    braceChip.type = "button";
    braceChip.title = `Insert block tokens`;
    braceChip.addEventListener("click", () => emit("insert-snippet", `${syn.openBlockToken}\n  \n${syn.closeBlockToken}`));
    frag.appendChild(braceChip);
  }

  dom.cheatsheetChips.appendChild(frag);
}

export function refreshWarningsAndDerivedViews() {
  const state = getState();
  const warnings = computeRuleWarnings(state.activeIR);
  for (let i = 0; i < (state.activeIR.rules || []).length; i++) {
    updateCardDerivedUI(i, warnings[i]);
  }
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
  emit("ir-meta-changed");
}

export function renderRulesPanel() {
  const state = getState();
  renderCapabilityChips();
  syncQuickStyleBar();
  cardRefs.clear();

  const activeCaps = getCapabilities(state.activeIR);
  const rules = state.activeIR.rules || [];
  const warnings = computeRuleWarnings(state.activeIR);
  dom.rulesAccordions.innerHTML = "";

  const visibleGroups = ACCORDION_GROUPS.filter((g) => !g.domain || activeCaps.has(g.domain));
  for (const group of visibleGroups) {
    const details = document.createElement("details");
    details.className = "rule-accordion";
    details.dataset.groupId = group.id;
    const matching = group.actions
      ? rules.map((rule, idx) => ({ rule, idx })).filter((entry) => group.actions.includes(entry.rule.action))
      : [];
    details.open = state.openAccordions.has(group.id) || (matching.length > 0 && visibleGroups.length <= 3);
    details.addEventListener("toggle", () => {
      if (details.open) state.openAccordions.add(group.id);
      else state.openAccordions.delete(group.id);
    });

    const summary = document.createElement("summary");
    summary.className = "rule-accordion-summary";
    const left = el("span", "accordion-title-wrap");
    left.append(createChevronSvg(), el("span", "accordion-title", group.label));

    const right = el("span", "accordion-right");
    if (group.actions) {
      const warnDot = el("span", "accordion-warn-dot");
      warnDot.dataset.warnDot = group.id;
      warnDot.title = "Check rule warnings inside";
      warnDot.hidden = !matching.some((entry) => warnings[entry.idx].length > 0);
      right.append(warnDot, el("span", "accordion-count", String(matching.length)));
    } else if (group.isOperators) {
      right.appendChild(el("span", "accordion-count", String(VALID_OPERATORS.length)));
    }
    summary.append(left, right);
    details.appendChild(summary);

    const body = el("div", "accordion-body");
    if (group.isOperators) {
      body.appendChild(buildOperatorsGrid());
    } else if (group.isMacros) {
      if (matching.length === 0) body.appendChild(el("p", "accordion-empty", "Create your own words or shorthand commands that trigger existing rules."));
      else for (const { rule, idx } of matching) body.appendChild(buildRuleCard(rule, idx, warnings[idx]));
      body.appendChild(buildMacroCreatorSection());
    } else if (matching.length === 0) {
      body.appendChild(el("p", "accordion-empty", "No rules in this category for the current preset."));
    } else {
      for (const { rule, idx } of matching) body.appendChild(buildRuleCard(rule, idx, warnings[idx]));
    }

    details.appendChild(body);
    dom.rulesAccordions.appendChild(details);
  }

  renderCheatSheet();
  emit("ir-meta-changed");
}

export function initRulesPanel() {
  dom.capabilityChips = document.getElementById("capability-chips");
  dom.blockStyleBadge = document.getElementById("block-style-badge");
  dom.styleCaseSensitive = document.getElementById("style-case-sensitive");
  dom.styleCommentPrefix = document.getElementById("style-comment-prefix");
  dom.styleBlockStyle = document.getElementById("style-block-style");
  dom.styleEndKeywordWrap = document.getElementById("style-end-keyword-wrap");
  dom.styleEndKeyword = document.getElementById("style-end-keyword");
  dom.styleBracesWrap = document.getElementById("style-braces-wrap");
  dom.styleOpenToken = document.getElementById("style-open-token");
  dom.styleCloseToken = document.getElementById("style-close-token");
  dom.sepBtns = Array.from(document.querySelectorAll("[data-separator]"));
  dom.syntaxPreviewCode = document.getElementById("syntax-preview-code");
  dom.rulesAccordions = document.getElementById("rules-accordions");
  dom.cheatsheetChips = document.getElementById("cheatsheet-chips");

  setupQuickStyleBar();
}
