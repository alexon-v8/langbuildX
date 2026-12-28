/**
 * langbuildX — Reactive Event / State Rules Simulator Runtime
 * Zero-dependency, offline ES2022 module.
 */

const STYLE_ID = "lbx-rules-runtime-style";

function ensureStyles() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.lbx-rules-root {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  color: var(--text-primary, #edf2f7);
  font-family: var(--font-ui, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
}
.lbx-rules-section {
  background: var(--bg-panel, #161a22);
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
  border-radius: var(--radius-card, 12px);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.lbx-rules-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.lbx-rules-section-title {
  margin: 0;
  font-size: 0.84rem;
  font-weight: 650;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted, #94a3b8);
}
.lbx-rules-reset-btn {
  appearance: none;
  border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.16));
  background: var(--bg-card, #1d222d);
  color: var(--text-primary, #edf2f7);
  font-size: 0.78rem;
  font-weight: 500;
  padding: 5px 11px;
  border-radius: var(--radius-ctrl, 8px);
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease;
}
.lbx-rules-reset-btn:hover {
  background: var(--bg-card-hover, #232937);
  border-color: var(--accent-blue, #6ea8fe);
}
.lbx-rules-states-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(145px, 1fr));
  gap: 10px;
}
.lbx-rules-state-card {
  background: var(--bg-card, #1d222d);
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
  border-radius: var(--radius-ctrl, 8px);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  transition: border-color 180ms ease, background 180ms ease;
}
@keyframes lbxRulesPulse {
  0% {
    box-shadow: 0 0 0 0 rgba(74, 222, 128, 0.55);
    border-color: var(--accent-green, #4ade80);
    background: rgba(74, 222, 128, 0.16);
  }
  100% {
    box-shadow: 0 0 0 8px rgba(74, 222, 128, 0);
    border-color: var(--border-subtle, rgba(255, 255, 255, 0.08));
    background: var(--bg-card, #1d222d);
  }
}
.lbx-rules-state-card.is-pulsing {
  animation: lbxRulesPulse 750ms ease-out;
}
.lbx-rules-state-key {
  font-size: 0.76rem;
  color: var(--text-muted, #94a3b8);
  font-family: var(--font-mono, ui-monospace, monospace);
}
.lbx-rules-state-val {
  font-size: 1.05rem;
  font-weight: 650;
  color: var(--text-primary, #edf2f7);
  word-break: break-word;
}
.lbx-rules-state-val.is-on { color: var(--accent-green, #4ade80); }
.lbx-rules-state-val.is-off { color: var(--text-muted, #94a3b8); }
.lbx-rules-state-val.is-num {
  color: var(--accent-blue, #6ea8fe);
  font-family: var(--font-mono, ui-monospace, monospace);
}
.lbx-rules-events {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.lbx-rules-event-btn {
  appearance: none;
  border: 1px solid rgba(110, 168, 254, 0.35);
  background: rgba(110, 168, 254, 0.12);
  color: var(--accent-blue, #6ea8fe);
  font-size: 0.85rem;
  font-weight: 600;
  padding: 8px 14px;
  border-radius: var(--radius-ctrl, 8px);
  cursor: pointer;
  transition: transform 100ms ease, background 140ms ease, border-color 140ms ease;
}
.lbx-rules-event-btn:hover {
  background: rgba(110, 168, 254, 0.22);
  border-color: var(--accent-blue, #6ea8fe);
  transform: translateY(-1px);
}
.lbx-rules-event-btn:active {
  transform: translateY(0);
}
.lbx-rules-log {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
}
.lbx-rules-log-item {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.8rem;
  line-height: 1.45;
  padding: 7px 10px;
  border-radius: 6px;
  background: var(--bg-card, #1d222d);
  border-left: 3px solid var(--accent-blue, #6ea8fe);
  color: var(--text-primary, #edf2f7);
}
.lbx-rules-log-empty {
  font-size: 0.82rem;
  color: var(--text-muted, #94a3b8);
}
.lbx-rules-empty {
  background: var(--bg-panel, #161a22);
  border: 1px dashed var(--border-strong, rgba(255, 255, 255, 0.16));
  border-radius: var(--radius-card, 12px);
  padding: 28px 20px;
  text-align: center;
  color: var(--text-muted, #94a3b8);
}
.lbx-rules-empty strong {
  display: block;
  color: var(--text-primary, #edf2f7);
  margin-bottom: 6px;
}
`;
  document.head.appendChild(style);
}

function cloneStates(src) {
  const out = {};
  if (src && typeof src === "object") {
    for (const [k, v] of Object.entries(src)) {
      out[k] = v;
    }
  }
  return out;
}

function valueClass(val) {
  if (typeof val === "number") return "is-num";
  if (val === true) return "is-on";
  if (val === false) return "is-off";
  const lower = String(val ?? "").trim().toLowerCase();
  if (lower === "on" || lower === "open" || lower === "unlocked" || lower === "active" || lower === "armed") {
    return "is-on";
  }
  if (lower === "off" || lower === "closed" || lower === "locked" || lower === "idle" || lower === "disarmed") {
    return "is-off";
  }
  return "";
}

/**
 * Mount the interactive Event / State Simulator inside containerEl.
 *
 * @param {HTMLElement} containerEl
 * @param {object} rulesArtifact
 * @returns {{ destroy: () => void }}
 */
export function mountRulesRuntime(containerEl, rulesArtifact) {
  if (!containerEl) return { destroy() {} };
  ensureStyles();

  let destroyed = false;
  containerEl.innerHTML = "";

  const root = document.createElement("div");
  root.className = "lbx-rules-root";
  containerEl.appendChild(root);

  const initialStates = cloneStates(rulesArtifact?.states);
  const triggers = Array.isArray(rulesArtifact?.triggers) ? rulesArtifact.triggers : [];
  const initialLog = Array.isArray(rulesArtifact?.log) ? rulesArtifact.log.map(String) : [];

  if (Object.keys(initialStates).length === 0 && triggers.length === 0) {
    const empty = document.createElement("div");
    empty.className = "lbx-rules-empty";
    const strong = document.createElement("strong");
    strong.textContent = "No states or triggers yet";
    const p = document.createElement("span");
    p.textContent = "Define state variables and event triggers, then click Run to simulate.";
    empty.append(strong, p);
    root.appendChild(empty);
    return {
      destroy() {
        destroyed = true;
        containerEl.innerHTML = "";
      }
    };
  }

  let states = cloneStates(initialStates);
  let logEntries = initialLog.slice();
  const changedKeys = new Set();

  // Unique event names in declared order
  const uniqueEvents = [];
  const seenEvents = new Set();
  for (const trig of triggers) {
    if (!trig || trig.event === undefined || trig.event === null) continue;
    const evName = String(trig.event);
    if (!evName || seenEvents.has(evName)) continue;
    seenEvents.add(evName);
    uniqueEvents.push(evName);
  }

  function fireEvent(eventName) {
    if (destroyed) return;
    changedKeys.clear();
    const matching = triggers.filter((t) => t && String(t.event) === eventName);

    let firedAnyMessage = false;
    const changeSummaries = [];

    for (const trig of matching) {
      if (trig.setState && typeof trig.setState === "object") {
        for (const [k, v] of Object.entries(trig.setState)) {
          if (states[k] !== v) {
            changedKeys.add(k);
          }
          states[k] = v;
          changeSummaries.push(`${k} → ${String(v)}`);
        }
      }
      if (trig.message) {
        logEntries.push(`[${eventName}] ${String(trig.message)}`);
        firedAnyMessage = true;
      }
    }

    if (!firedAnyMessage) {
      if (changeSummaries.length > 0) {
        logEntries.push(`[${eventName}] ${changeSummaries.join(", ")}`);
      } else {
        logEntries.push(`[${eventName}] event fired`);
      }
    }

    render();
  }

  function resetAll() {
    changedKeys.clear();
    states = cloneStates(initialStates);
    logEntries = initialLog.slice();
    render();
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = "";

    // State cards section
    const stateSec = document.createElement("div");
    stateSec.className = "lbx-rules-section";

    const stateHead = document.createElement("div");
    stateHead.className = "lbx-rules-section-head";
    const stateTitle = document.createElement("h4");
    stateTitle.className = "lbx-rules-section-title";
    stateTitle.textContent = "Live States";
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "lbx-rules-reset-btn";
    resetBtn.dataset.action = "reset";
    resetBtn.textContent = "Reset States";
    resetBtn.addEventListener("click", resetAll);
    stateHead.append(stateTitle, resetBtn);
    stateSec.appendChild(stateHead);

    const stateKeys = Object.keys(states);
    if (stateKeys.length > 0) {
      const grid = document.createElement("div");
      grid.className = "lbx-rules-states-grid";
      for (const key of stateKeys) {
        const card = document.createElement("div");
        card.className = "lbx-rules-state-card";
        card.dataset.stateKey = key;
        if (changedKeys.has(key)) {
          card.classList.add("is-pulsing");
        }
        const kEl = document.createElement("span");
        kEl.className = "lbx-rules-state-key";
        kEl.textContent = key;

        const vEl = document.createElement("span");
        vEl.className = `lbx-rules-state-val ${valueClass(states[key])}`.trim();
        vEl.textContent = String(states[key]);

        card.append(kEl, vEl);
        grid.appendChild(card);
      }
      stateSec.appendChild(grid);
    } else {
      const emptyState = document.createElement("span");
      emptyState.className = "lbx-rules-log-empty";
      emptyState.textContent = "No state variables defined yet.";
      stateSec.appendChild(emptyState);
    }
    root.appendChild(stateSec);

    // Event trigger buttons section
    if (uniqueEvents.length > 0) {
      const evSec = document.createElement("div");
      evSec.className = "lbx-rules-section";

      const evHead = document.createElement("div");
      evHead.className = "lbx-rules-section-head";
      const evTitle = document.createElement("h4");
      evTitle.className = "lbx-rules-section-title";
      evTitle.textContent = "Event Triggers";
      evHead.appendChild(evTitle);
      evSec.appendChild(evHead);

      const evRow = document.createElement("div");
      evRow.className = "lbx-rules-events";
      for (const evName of uniqueEvents) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "lbx-rules-event-btn";
        btn.dataset.event = evName;
        btn.textContent = `⚡ ${evName}`;
        btn.addEventListener("click", () => fireEvent(evName));
        evRow.appendChild(btn);
      }
      evSec.appendChild(evRow);
      root.appendChild(evSec);
    }

    // Event history log section
    const logSec = document.createElement("div");
    logSec.className = "lbx-rules-section";

    const logHead = document.createElement("div");
    logHead.className = "lbx-rules-section-head";
    const logTitle = document.createElement("h4");
    logTitle.className = "lbx-rules-section-title";
    logTitle.textContent = `Event History (${logEntries.length})`;
    logHead.appendChild(logTitle);
    logSec.appendChild(logHead);

    const logBox = document.createElement("div");
    logBox.className = "lbx-rules-log";
    if (logEntries.length === 0) {
      const emptyLog = document.createElement("span");
      emptyLog.className = "lbx-rules-log-empty";
      emptyLog.textContent = "Click an event trigger above to see transitions logged here.";
      logBox.appendChild(emptyLog);
    } else {
      for (const entry of logEntries) {
        const item = document.createElement("div");
        item.className = "lbx-rules-log-item";
        item.textContent = entry;
        logBox.appendChild(item);
      }
      logBox.scrollTop = logBox.scrollHeight;
    }
    logSec.appendChild(logBox);
    root.appendChild(logSec);
  }

  render();

  return {
    destroy() {
      destroyed = true;
      containerEl.innerHTML = "";
    }
  };
}
