/**
 * langbuildX — Dynamic Language Guide Panel
 * Renders whatever `language.manifest.json` defines: name, domain badge,
 * description, clickable Snippet Cards, syntax reference tokens, safe
 * markdown docs (text nodes only, zero raw innerHTML), and quick buttons
 * to edit `lang/compiler.js` / `lang/runtime.js` in Pro IDE.
 */

import { getState, el, emit, subscribe } from "../state.js";

const dom = {};
let hooks = {
  onOpenInProIde: () => {},
};

function renderSafeMarkdown(container, markdown) {
  const text = String(markdown ?? "").trim();
  if (!text) return;

  const lines = text.split(/\r?\n/);
  let inCodeBlock = false;
  let codeLines = [];
  let listEl = null;

  const flushList = () => {
    if (listEl) {
      container.appendChild(listEl);
      listEl = null;
    }
  };

  const flushCode = () => {
    if (codeLines.length > 0) {
      const pre = el("pre", "guide-md-code", codeLines.join("\n"));
      container.appendChild(pre);
      codeLines = [];
    }
  };

  const appendInlineFormatted = (parent, line) => {
    // Safe inline tokenizer for `code` and **bold** using text nodes only
    const re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
    let last = 0;
    let m;
    while ((m = re.exec(line)) !== null) {
      if (m.index > last) {
        parent.appendChild(document.createTextNode(line.slice(last, m.index)));
      }
      const tok = m[0];
      if (tok.startsWith("`") && tok.endsWith("`")) {
        parent.appendChild(el("code", "guide-md-inline-code", tok.slice(1, -1)));
      } else if (tok.startsWith("**") && tok.endsWith("**")) {
        parent.appendChild(el("strong", null, tok.slice(2, -2)));
      } else {
        parent.appendChild(document.createTextNode(tok));
      }
      last = re.lastIndex;
    }
    if (last < line.length) {
      parent.appendChild(document.createTextNode(line.slice(last)));
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      flushList();
      if (inCodeBlock) {
        flushCode();
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }
    if (inCodeBlock) {
      codeLines.push(rawLine);
      continue;
    }
    if (!trimmed) {
      flushList();
      continue;
    }
    if (/^###\s+/.test(trimmed)) {
      flushList();
      container.appendChild(el("h4", "guide-md-h4", trimmed.replace(/^###\s+/, "")));
    } else if (/^##\s+/.test(trimmed)) {
      flushList();
      container.appendChild(el("h3", "guide-md-h3", trimmed.replace(/^##\s+/, "")));
    } else if (/^#\s+/.test(trimmed)) {
      flushList();
      container.appendChild(el("h2", "guide-md-h2", trimmed.replace(/^#\s+/, "")));
    } else if (/^[-*]\s+/.test(trimmed)) {
      if (!listEl) listEl = el("ul", "guide-md-list");
      const li = el("li");
      appendInlineFormatted(li, trimmed.replace(/^[-*]\s+/, ""));
      listEl.appendChild(li);
    } else {
      flushList();
      const p = el("p", "guide-md-p");
      appendInlineFormatted(p, trimmed);
      container.appendChild(p);
    }
  }
  flushList();
  if (inCodeBlock) flushCode();
}

function renderTokenGroup(parent, label, items, tokenClass) {
  if (!Array.isArray(items) || items.length === 0) return;
  const group = el("div", "guide-token-group");
  group.appendChild(el("span", "guide-token-label", label));
  const list = el("div", "guide-token-list");
  for (const item of items) {
    const chip = el("code", `guide-token-chip ${tokenClass || ""}`, String(item));
    list.appendChild(chip);
  }
  group.appendChild(list);
  parent.appendChild(group);
}

export function renderLanguageGuide() {
  const container = dom.container;
  if (!container) return;

  const state = getState();
  const bundle = state.bundle;
  const manifest = bundle?.manifest || null;

  container.textContent = "";

  if (dom.extBadge) {
    dom.extBadge.textContent = manifest?.fileExt ? `.${manifest.fileExt}` : "no bundle";
  }

  if (!manifest) {
    const empty = el("div", "guide-empty");
    empty.appendChild(el("p", "guide-empty-title", "No language loaded"));
    empty.appendChild(
      el(
        "p",
        "guide-empty-desc",
        "Open a .lbx language pack or create an Empty Skeleton in Pro IDE to inspect syntax, snippets, and docs."
      )
    );
    container.appendChild(empty);
    if (dom.chips) dom.chips.textContent = "";
    return;
  }

  // Header card: name, domain badge, description
  const headerCard = el("div", "guide-header-card");
  const titleRow = el("div", "guide-title-row");
  titleRow.appendChild(el("h3", "guide-lang-name", manifest.name || "Untitled Language"));
  if (manifest.domain) {
    titleRow.appendChild(el("span", "guide-domain-badge", String(manifest.domain)));
  }
  if (manifest.interactive) {
    titleRow.appendChild(el("span", "guide-interactive-badge", "Interactive"));
  }
  headerCard.appendChild(titleRow);
  if (manifest.description) {
    headerCard.appendChild(el("p", "guide-lang-desc", manifest.description));
  }

  // Quick edit buttons to jump to Pro IDE
  const actionsRow = el("div", "guide-actions-row");
  const editCompilerBtn = el("button", "secondary-btn guide-action-btn", "Edit compiler.js");
  editCompilerBtn.type = "button";
  editCompilerBtn.addEventListener("click", () => hooks.onOpenInProIde("lang/compiler.js"));

  const editRuntimeBtn = el("button", "secondary-btn guide-action-btn", "Edit runtime.js");
  editRuntimeBtn.type = "button";
  editRuntimeBtn.addEventListener("click", () => hooks.onOpenInProIde("lang/runtime.js"));

  const editManifestBtn = el("button", "secondary-btn guide-action-btn", "Manifest");
  editManifestBtn.type = "button";
  editManifestBtn.addEventListener("click", () => hooks.onOpenInProIde("language.manifest.json"));

  actionsRow.append(editCompilerBtn, editRuntimeBtn, editManifestBtn);
  headerCard.appendChild(actionsRow);
  container.appendChild(headerCard);

  // Snippets section
  const snippets = Array.isArray(manifest.snippets) ? manifest.snippets : [];
  if (snippets.length > 0) {
    const snipSection = el("div", "guide-section");
    snipSection.appendChild(el("div", "guide-section-title", "Snippets"));
    const grid = el("div", "guide-snippet-list");
    for (const snip of snippets) {
      if (!snip || typeof snip !== "object") continue;
      const card = el("button", "guide-snippet-card");
      card.type = "button";
      const top = el("div", "guide-snippet-top");
      top.appendChild(el("span", "guide-snippet-title", snip.title || snip.pattern || "Snippet"));
      card.appendChild(top);
      if (snip.pattern) {
        card.appendChild(el("code", "guide-snippet-pattern", snip.pattern));
      }
      if (snip.description) {
        card.appendChild(el("span", "guide-snippet-desc", snip.description));
      }
      card.addEventListener("click", () => {
        emit("insert-snippet", String(snip.insertText ?? snip.pattern ?? ""));
      });
      grid.appendChild(card);
    }
    snipSection.appendChild(grid);
    container.appendChild(snipSection);
  }

  // Syntax Reference section
  const syn = manifest.syntax && typeof manifest.syntax === "object" ? manifest.syntax : {};
  const hasAnySyntax =
    Boolean(syn.commentPrefix) ||
    (syn.keywords?.length > 0) ||
    (syn.types?.length > 0) ||
    (syn.builtins?.length > 0) ||
    (syn.operators?.length > 0) ||
    (syn.stringDelimiters?.length > 0);

  if (hasAnySyntax) {
    const synSection = el("div", "guide-section");
    synSection.appendChild(el("div", "guide-section-title", "Syntax Reference"));
    if (syn.commentPrefix) {
      renderTokenGroup(synSection, "Comment", [syn.commentPrefix], "tok-comment");
    }
    renderTokenGroup(synSection, "Keywords", syn.keywords, "tok-keyword");
    renderTokenGroup(synSection, "Types", syn.types, "tok-type");
    renderTokenGroup(synSection, "Built-ins", syn.builtins, "tok-builtin");
    renderTokenGroup(synSection, "Operators", syn.operators, "tok-operator");
    renderTokenGroup(synSection, "Strings", syn.stringDelimiters, "tok-string");
    container.appendChild(synSection);
  }

  // Docs Markdown section (safe text nodes only)
  if (manifest.docsMarkdown && String(manifest.docsMarkdown).trim()) {
    const docsSection = el("div", "guide-section");
    docsSection.appendChild(el("div", "guide-section-title", "Documentation"));
    const mdWrap = el("div", "guide-md");
    renderSafeMarkdown(mdWrap, manifest.docsMarkdown);
    docsSection.appendChild(mdWrap);
    container.appendChild(docsSection);
  }

  // Bottom quick-insert cheat-sheet strip
  if (dom.chips) {
    dom.chips.textContent = "";
    const chipItems = snippets.slice(0, 8);
    if (chipItems.length === 0) {
      dom.chips.appendChild(el("span", "guide-chips-empty", "Define snippets in language.manifest.json"));
    } else {
      for (const s of chipItems) {
        const chip = el("button", "cheat-chip", s.title || s.pattern || "Snippet");
        chip.type = "button";
        chip.title = s.description || s.insertText || "";
        chip.addEventListener("click", () => {
          emit("insert-snippet", String(s.insertText ?? s.pattern ?? ""));
        });
        dom.chips.appendChild(chip);
      }
    }
  }
}

export function initLanguageGuide({ onOpenInProIde } = {}) {
  if (typeof onOpenInProIde === "function") hooks.onOpenInProIde = onOpenInProIde;
  dom.container = document.getElementById("language-guide-body");
  dom.extBadge = document.getElementById("lang-ext-badge");
  dom.chips = document.getElementById("cheatsheet-chips");

  subscribe("bundle-changed", renderLanguageGuide);
  renderLanguageGuide();
}
