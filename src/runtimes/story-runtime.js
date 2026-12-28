/**
 * langbuildX — Interactive Branching Story Runtime
 * Zero-dependency, offline ES2022 module.
 */

const STYLE_ID = "lbx-story-runtime-style";

function ensureStyles() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.lbx-story-root {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  color: var(--text-primary, #edf2f7);
  font-family: var(--font-ui, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
}
.lbx-story-card {
  background: var(--bg-panel, #161a22);
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
  border-radius: var(--radius-card, 12px);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
}
.lbx-story-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
}
.lbx-story-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.lbx-story-title {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 650;
  color: var(--text-primary, #edf2f7);
  letter-spacing: -0.01em;
}
.lbx-story-scene-pill {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.72rem;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bg-card, #1d222d);
  color: var(--text-muted, #94a3b8);
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
}
.lbx-story-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.lbx-story-ctrl-btn {
  appearance: none;
  border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.16));
  background: var(--bg-card, #1d222d);
  color: var(--text-primary, #edf2f7);
  font-size: 0.8rem;
  font-weight: 500;
  padding: 6px 12px;
  border-radius: var(--radius-ctrl, 8px);
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, opacity 140ms ease;
}
.lbx-story-ctrl-btn:hover:not(:disabled) {
  background: var(--bg-card-hover, #232937);
  border-color: var(--accent-blue, #6ea8fe);
}
.lbx-story-ctrl-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}
.lbx-story-flags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.lbx-story-flag-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.74rem;
  font-weight: 500;
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(74, 222, 128, 0.14);
  color: var(--accent-green, #4ade80);
  border: 1px solid rgba(74, 222, 128, 0.3);
}
.lbx-story-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.lbx-story-line {
  margin: 0;
  font-size: 0.96rem;
  line-height: 1.65;
  color: var(--text-primary, #edf2f7);
}
.lbx-story-choices {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 8px;
}
.lbx-story-choice-btn {
  appearance: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  text-align: left;
  padding: 12px 16px;
  border-radius: var(--radius-ctrl, 8px);
  border: 1px solid rgba(110, 168, 254, 0.28);
  background: var(--bg-card, #1d222d);
  color: var(--text-primary, #edf2f7);
  font-size: 0.92rem;
  font-weight: 500;
  cursor: pointer;
  transition: transform 120ms ease, background 140ms ease, border-color 140ms ease;
}
.lbx-story-choice-btn:hover {
  background: rgba(110, 168, 254, 0.14);
  border-color: var(--accent-blue, #6ea8fe);
  transform: translateX(2px);
}
.lbx-story-choice-arrow {
  color: var(--accent-blue, #6ea8fe);
  font-weight: 700;
  flex-shrink: 0;
}
.lbx-story-end {
  padding: 12px 14px;
  border-radius: var(--radius-ctrl, 8px);
  background: rgba(251, 191, 36, 0.1);
  border: 1px solid rgba(251, 191, 36, 0.25);
  color: var(--accent-amber, #fbbf24);
  font-size: 0.86rem;
}
.lbx-story-empty {
  background: var(--bg-panel, #161a22);
  border: 1px dashed var(--border-strong, rgba(255, 255, 255, 0.16));
  border-radius: var(--radius-card, 12px);
  padding: 28px 20px;
  text-align: center;
  color: var(--text-muted, #94a3b8);
}
.lbx-story-empty strong {
  display: block;
  color: var(--text-primary, #edf2f7);
  margin-bottom: 6px;
}
`;
  document.head.appendChild(style);
}

function cloneFlags(src) {
  const out = Object.create(null);
  if (src && typeof src === "object") {
    for (const [k, v] of Object.entries(src)) {
      out[k] = Boolean(v);
    }
  }
  return out;
}

function applySetFlag(flags, spec) {
  if (!spec) return;
  if (typeof spec === "string") {
    const trimmed = spec.trim();
    if (!trimmed) return;
    if (trimmed.includes("=")) {
      const idx = trimmed.indexOf("=");
      const key = trimmed.slice(0, idx).trim();
      const raw = trimmed.slice(idx + 1).trim().toLowerCase();
      if (key) flags[key] = raw !== "false" && raw !== "0" && raw !== "no" && raw !== "off";
      return;
    }
    if (trimmed.startsWith("!")) {
      const key = trimmed.slice(1).trim();
      if (key) flags[key] = false;
      return;
    }
    flags[trimmed] = true;
    return;
  }
  if (typeof spec === "object") {
    for (const [k, v] of Object.entries(spec)) {
      flags[k] = Boolean(v);
    }
  }
}

function isFlagSatisfied(flags, ifFlag) {
  if (!ifFlag) return true;
  const spec = String(ifFlag).trim();
  if (!spec) return true;
  if (spec.startsWith("!")) {
    return !flags[spec.slice(1).trim()];
  }
  return Boolean(flags[spec]);
}

/**
 * Mount an interactive branching story player inside containerEl.
 *
 * @param {HTMLElement} containerEl
 * @param {object} storyArtifact
 * @returns {{ destroy: () => void }}
 */
export function mountStoryRuntime(containerEl, storyArtifact) {
  if (!containerEl) return { destroy() {} };
  ensureStyles();

  let destroyed = false;
  containerEl.innerHTML = "";

  const root = document.createElement("div");
  root.className = "lbx-story-root";
  containerEl.appendChild(root);

  const scenes = Array.isArray(storyArtifact?.scenes) ? storyArtifact.scenes : [];
  if (scenes.length === 0) {
    const empty = document.createElement("div");
    empty.className = "lbx-story-empty";
    const strong = document.createElement("strong");
    strong.textContent = "No story scenes yet";
    const p = document.createElement("span");
    p.textContent = "Add a scene block and click Run to play your interactive story here.";
    empty.append(strong, p);
    root.appendChild(empty);
    return {
      destroy() {
        destroyed = true;
        containerEl.innerHTML = "";
      }
    };
  }

  const sceneMap = new Map();
  for (const s of scenes) {
    if (s && s.id !== undefined && s.id !== null) {
      sceneMap.set(String(s.id), s);
    }
  }

  const startSceneId =
    storyArtifact?.startScene && sceneMap.has(String(storyArtifact.startScene))
      ? String(storyArtifact.startScene)
      : String(scenes[0].id);

  let currentId = startSceneId;
  let flags = cloneFlags(storyArtifact?.initialFlags);
  let history = [];

  function restart() {
    currentId = startSceneId;
    flags = cloneFlags(storyArtifact?.initialFlags);
    history = [];
    render();
  }

  function goBack() {
    if (history.length === 0) return;
    const prev = history.pop();
    currentId = prev.sceneId;
    flags = prev.flagsSnapshot;
    render();
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = "";

    const scene = sceneMap.get(currentId);
    const card = document.createElement("div");
    card.className = "lbx-story-card";

    // Header
    const header = document.createElement("div");
    header.className = "lbx-story-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "lbx-story-title-wrap";

    const title = document.createElement("h3");
    title.className = "lbx-story-title";
    title.textContent = scene?.title || currentId;

    const pill = document.createElement("span");
    pill.className = "lbx-story-scene-pill";
    pill.textContent = currentId;

    titleWrap.append(title, pill);

    const actions = document.createElement("div");
    actions.className = "lbx-story-actions";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "lbx-story-ctrl-btn";
    backBtn.dataset.action = "back";
    backBtn.textContent = "Back";
    backBtn.disabled = history.length === 0;
    backBtn.addEventListener("click", goBack);

    const restartBtn = document.createElement("button");
    restartBtn.type = "button";
    restartBtn.className = "lbx-story-ctrl-btn";
    restartBtn.dataset.action = "restart";
    restartBtn.textContent = "Restart Story";
    restartBtn.addEventListener("click", restart);

    actions.append(backBtn, restartBtn);
    header.append(titleWrap, actions);
    card.appendChild(header);

    // Active flag badges
    const activeFlags = Object.keys(flags).filter((k) => Boolean(flags[k]));
    if (activeFlags.length > 0) {
      const flagBar = document.createElement("div");
      flagBar.className = "lbx-story-flags";
      for (const flagName of activeFlags) {
        const badge = document.createElement("span");
        badge.className = "lbx-story-flag-badge";
        badge.textContent = `✓ ${flagName}`;
        flagBar.appendChild(badge);
      }
      card.appendChild(flagBar);
    }

    if (!scene) {
      const missing = document.createElement("div");
      missing.className = "lbx-story-end";
      missing.textContent = `Scene "${currentId}" was not found. Use Back or Restart Story to continue.`;
      card.appendChild(missing);
      root.appendChild(card);
      return;
    }

    // Narration paragraphs
    const body = document.createElement("div");
    body.className = "lbx-story-body";
    const lines = Array.isArray(scene.lines) ? scene.lines : [];
    for (const line of lines) {
      const p = document.createElement("p");
      p.className = "lbx-story-line";
      p.textContent = String(line);
      body.appendChild(p);
    }
    card.appendChild(body);

    // Choices
    const rawChoices = Array.isArray(scene.choices) ? scene.choices : [];
    const visibleChoices = rawChoices.filter((c) => c && isFlagSatisfied(flags, c.ifFlag));

    const choicesWrap = document.createElement("div");
    choicesWrap.className = "lbx-story-choices";

    if (visibleChoices.length === 0) {
      const endBanner = document.createElement("div");
      endBanner.className = "lbx-story-end";
      endBanner.textContent = "End of this branch — click Restart Story to play again.";
      choicesWrap.appendChild(endBanner);
    } else {
      for (const choice of visibleChoices) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "lbx-story-choice-btn";

        const label = document.createElement("span");
        label.textContent = String(choice.label || choice.target || "Continue");

        const arrow = document.createElement("span");
        arrow.className = "lbx-story-choice-arrow";
        arrow.textContent = "→";

        btn.append(label, arrow);
        btn.addEventListener("click", () => {
          if (destroyed) return;
          history.push({ sceneId: currentId, flagsSnapshot: cloneFlags(flags) });
          if (choice.setFlag) {
            applySetFlag(flags, choice.setFlag);
          }
          if (choice.target !== undefined && choice.target !== null && String(choice.target) !== "") {
            currentId = String(choice.target);
          }
          render();
        });
        choicesWrap.appendChild(btn);
      }
    }

    card.appendChild(choicesWrap);
    root.appendChild(card);
  }

  render();

  return {
    destroy() {
      destroyed = true;
      containerEl.innerHTML = "";
    }
  };
}
