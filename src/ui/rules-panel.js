/**
 * langbuildX — Visual Rule Builder Panel
 * Quick Style Bar, plain-English <details> accordions, editable Rule Cards,
 * {slot} pills & Insert chips, live mini-previews, collision/missing-slot warnings,
 * inline custom MACRO builder, operators grid, and sticky Cheat-Sheet strip.
 */

import { VALID_OPERATORS } from "../ir-schema.js";
import { extractRuleSlots } from "../compiler.js";
import {
  RULE_META,
  ACCORDION_GROUPS,
  OPERATOR_LABELS,
  getState,
  el,
  emit,
  scheduleSave,
} from "../state.js";

const cardRefs = new Map();
const dom = {};

function getSlotKind(slotName) {
  const n = String(slotName).toLowerCase();
  if (n === "name") return "name";
  if (n === "cond" || n === "condition") return "cond";
  if (["expr", "value", "message", "count", "times"].includes(n)) return "value";
  return "other";
}

function sampleValueForSlot(slotName, action) {
  const state = getState();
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
  return state.activeIR.meta.caseSensitive ? trimmed : trimmed.toLowerCase();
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

export function syncQuickStyleBar() {
  const meta = getState().activeIR.meta || {};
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
    const state = getState();
    const next = dom.styleBlockStyle.value;
    state.activeIR.meta.blockStyle = next;
    if (next === "end_keyword" && !state.activeIR.meta.endKeyword) {
      state.activeIR.meta.endKeyword = "end";
    }
    syncQuickStyleBar();
    emit("ir-meta-changed");
    scheduleSave();
  });

  dom.styleEndKeyword.addEventListener("input", () => {
    const state = getState();
    const val = dom.styleEndKeyword.value.trim();
    state.activeIR.meta.endKeyword = val || "end";
    dom.blockStyleBadge.textContent = `end: ${state.activeIR.meta.endKeyword}`;
    emit("ir-meta-changed");
    scheduleSave();
  });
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

  const previewText = generateLivePreview(rule);
  refs.previewCode.textContent = previewText || "(empty pattern)";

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

  if (rule.action === "MACRO") {
    const delBtn = el("button", "rule-delete-btn");
    delBtn.type = "button";
    delBtn.title = "Delete custom shortcut";
    delBtn.setAttribute("aria-label", `Delete shortcut ${rule.pattern}`);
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

  if (rule.action === "MACRO" && rule.template) {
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
  const targetRules = (state.activeIR.rules || []).filter(
    (r) => r.action !== "MACRO" && r.pattern.trim()
  );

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
  const frag = document.createDocumentFragment();
  for (const rule of getState().activeIR.rules || []) {
    const snippet = generateLivePreview(rule);
    if (!snippet) continue;
    const chip = el("button", "cheatsheet-chip", snippet);
    chip.type = "button";
    const meta = RULE_META[rule.action];
    chip.title = `Insert ${meta ? meta.title.toLowerCase() : rule.action}: ${snippet}`;
    chip.addEventListener("click", () => emit("insert-snippet", snippet));
    frag.appendChild(chip);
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
  emit("ir-meta-changed");
}

export function initRulesPanel() {
  dom.blockStyleBadge = document.getElementById("block-style-badge");
  dom.styleCaseSensitive = document.getElementById("style-case-sensitive");
  dom.styleCommentPrefix = document.getElementById("style-comment-prefix");
  dom.styleBlockStyle = document.getElementById("style-block-style");
  dom.styleEndKeywordWrap = document.getElementById("style-end-keyword-wrap");
  dom.styleEndKeyword = document.getElementById("style-end-keyword");
  dom.rulesAccordions = document.getElementById("rules-accordions");
  dom.cheatsheetChips = document.getElementById("cheatsheet-chips");

  setupQuickStyleBar();
}
