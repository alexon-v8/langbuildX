/**
 * langbuildX — Fuzzy-Searchable Command Palette (Ctrl+Shift+P / F1)
 * Strictly zero-dependency ES2022 module using native <dialog>.
 */

function isWordBoundary(text, index) {
  if (index === 0) return true;
  const prev = text[index - 1];
  return prev === " " || prev === "-" || prev === "_" || prev === "/" || prev === ":";
}

/**
 * Compute a fuzzy match score for `query` against `text`.
 * Returns 0 if `query` is not a subsequence of `text`.
 */
export function fuzzyScore(query, text) {
  const q = String(query ?? "").trim();
  const t = String(text ?? "");
  if (!q) return 1;
  if (!t) return 0;

  const qLower = q.toLowerCase();
  const tLower = t.toLowerCase();

  if (t === q) return 1000;
  if (tLower === qLower) return 900;
  if (t.startsWith(q)) return 750 - Math.min(t.length - q.length, 60);
  if (tLower.startsWith(qLower)) return 700 - Math.min(t.length - q.length, 60);

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  let lastMatch = -1;

  for (let ti = 0; ti < tLower.length && qi < qLower.length; ti++) {
    if (tLower[ti] === qLower[qi]) {
      let charScore = 10;
      if (t[ti] === q[qi]) charScore += 2;
      if (isWordBoundary(t, ti)) charScore += 14;
      if (lastMatch === ti - 1) {
        consecutive += 1;
        charScore += 12 + consecutive * 4;
      } else {
        consecutive = 0;
        if (lastMatch >= 0) {
          charScore -= Math.min(ti - lastMatch - 1, 6);
        }
      }
      score += charScore;
      lastMatch = ti;
      qi += 1;
    }
  }

  if (qi < qLower.length) return 0;

  // Favor shorter, tighter targets
  const lengthPenalty = Math.min(Math.max(0, t.length - q.length), 40);
  return Math.max(1, score - lengthPenalty * 0.25);
}

/**
 * Create and manage a keyboard-first native <dialog> Command Palette.
 * @param {object} options
 * @param {() => Array<{ id?: string, label: string, description?: string, category?: string, shortcut?: string, run: () => void }>} options.getCommands
 */
export function createCommandPalette({ getCommands }) {
  let dialog = null;
  let input = null;
  let listEl = null;
  let filtered = [];
  let selectedIndex = 0;

  function ensureDom() {
    if (dialog || typeof document === "undefined") return;

    dialog = document.createElement("dialog");
    dialog.className = "cmd-palette-dialog";
    dialog.setAttribute("closedby", "any");
    dialog.setAttribute("aria-label", "Command Palette");

    const panel = document.createElement("div");
    panel.className = "cmd-palette-panel";

    input = document.createElement("input");
    input.type = "search";
    input.className = "cmd-palette-input";
    input.placeholder = "Type a command or search...";
    input.setAttribute("aria-label", "Search commands");
    input.setAttribute("autocomplete", "off");
    input.setAttribute("spellcheck", "false");

    listEl = document.createElement("div");
    listEl.className = "cmd-palette-list";
    listEl.setAttribute("role", "listbox");

    panel.appendChild(input);
    panel.appendChild(listEl);
    dialog.appendChild(panel);
    document.body.appendChild(dialog);

    input.addEventListener("input", () => {
      selectedIndex = 0;
      renderResults();
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (filtered.length > 0) {
          selectedIndex = (selectedIndex + 1) % filtered.length;
          updateActiveRow();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (filtered.length > 0) {
          selectedIndex = (selectedIndex - 1 + filtered.length) % filtered.length;
          updateActiveRow();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        executeSelected();
      } else if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    });

    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) {
        close();
      }
    });
  }

  function updateActiveRow() {
    if (!listEl) return;
    const rows = listEl.querySelectorAll(".cmd-palette-item");
    rows.forEach((row, idx) => {
      const isSelected = idx === selectedIndex;
      row.classList.toggle("is-selected", isSelected);
      row.setAttribute("aria-selected", isSelected ? "true" : "false");
      if (isSelected && typeof row.scrollIntoView === "function") {
        row.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function executeSelected() {
    const entry = filtered[selectedIndex];
    if (!entry) return;
    close();
    if (typeof entry.run === "function") {
      entry.run();
    }
  }

  function renderResults() {
    if (!listEl) return;
    const query = input ? input.value : "";
    const allCommands = typeof getCommands === "function" ? (getCommands() || []) : [];

    const scored = [];
    for (const cmd of allCommands) {
      if (!cmd || typeof cmd.label !== "string") continue;
      const haystack = [cmd.category, cmd.label, cmd.description].filter(Boolean).join(" ");
      const labelScore = fuzzyScore(query, cmd.label);
      const fullScore = fuzzyScore(query, haystack);
      const best = Math.max(labelScore * 1.2, fullScore);
      if (best > 0) {
        scored.push({ cmd, score: best });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.cmd.label.localeCompare(b.cmd.label));
    filtered = scored.map((s) => s.cmd);
    if (selectedIndex >= filtered.length) {
      selectedIndex = 0;
    }

    listEl.textContent = "";
    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "cmd-palette-empty";
      empty.textContent = "No matching commands";
      listEl.appendChild(empty);
      return;
    }

    filtered.forEach((cmd, idx) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "cmd-palette-item" + (idx === selectedIndex ? " is-selected" : "");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", idx === selectedIndex ? "true" : "false");

      const left = document.createElement("span");
      left.className = "cmd-palette-item-main";

      if (cmd.category) {
        const cat = document.createElement("span");
        cat.className = "cmd-palette-item-cat";
        cat.textContent = `${cmd.category}:`;
        left.appendChild(cat);
      }

      const label = document.createElement("span");
      label.className = "cmd-palette-item-label";
      label.textContent = cmd.label;
      left.appendChild(label);

      if (cmd.description) {
        const desc = document.createElement("span");
        desc.className = "cmd-palette-item-desc";
        desc.textContent = cmd.description;
        left.appendChild(desc);
      }

      row.appendChild(left);

      if (cmd.shortcut) {
        const kbd = document.createElement("kbd");
        kbd.className = "cmd-palette-kbd";
        kbd.textContent = cmd.shortcut;
        row.appendChild(kbd);
      }

      row.addEventListener("mouseenter", () => {
        selectedIndex = idx;
        updateActiveRow();
      });

      row.addEventListener("click", () => {
        selectedIndex = idx;
        executeSelected();
      });

      listEl.appendChild(row);
    });
  }

  function isOpen() {
    return Boolean(dialog && dialog.open);
  }

  function open() {
    ensureDom();
    if (!dialog) return;
    if (input) input.value = "";
    selectedIndex = 0;
    renderResults();
    if (!dialog.open && typeof dialog.showModal === "function") {
      dialog.showModal();
    }
    if (input) input.focus();
  }

  function close() {
    if (dialog && dialog.open && typeof dialog.close === "function") {
      dialog.close();
    }
  }

  function toggle() {
    if (isOpen()) close();
    else open();
  }

  return { open, close, isOpen, toggle };
}
