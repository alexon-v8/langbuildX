/**
 * langbuildX — Conversational Language Forge Agent UI
 * Renders the global slide-over drawer (accessible from Blank-Slate Launcher,
 * Simple Mode, and Pro IDE), live collapsible progress feed, interactive
 * clarification cards, safe multi-file diff & apply preview, AbortController
 * cancel, and 1-click Undo Last Forge.
 * Zero CDN dependencies, zero fake replies, zero hardcoded presets.
 */

import {
  formatBrainLabel,
  formatProviderShortName,
  resolveActiveProvider,
  saveActiveBrain,
} from "../ai-router.js";
import {
  runForgeAgent,
  computeFileDiff,
} from "../forge-agent.js";
import {
  getState,
  el,
  emit,
  subscribe,
  setStatus,
  showToast,
} from "../state.js";
import {
  getResolvedBrainContext,
  isAiEngineConfigured,
  openEngineDrawer,
  handlePuterSignInDirect,
  syncTopbarEnginePill,
  syncEngineHealthUI,
} from "./engine-drawer.js";

const dom = {};
let activeClarifyResolve = null;
let hooks = {
  onSwitchMobileOutput: () => {},
  onApplyForge: () => {},
  onUndoForge: () => {},
};

function isActiveBrainReady() {
  const ctx = getResolvedBrainContext();
  const provider = resolveActiveProvider(ctx);
  if (provider === "puter") return Boolean(ctx.isOnline && ctx.puterSignedIn);
  if (provider === "openrouter") return Boolean(ctx.isOnline && ctx.openRouterConnected);
  if (provider === "gemma-offline") return Boolean(ctx.gemmaReady);
  if (provider === "local") return Boolean(ctx.localServer?.baseUrl || isAiEngineConfigured());
  if (provider === "custom") return isAiEngineConfigured();
  if (provider === "bridge") return true;
  return false;
}

export function syncBrainPill() {
  if (!dom.aiBrainPill) return;
  const ctx = getResolvedBrainContext();
  const provider = resolveActiveProvider(ctx);
  const label = formatBrainLabel(ctx);
  dom.aiBrainPill.textContent = label;
  dom.aiBrainPill.dataset.brain = provider;
  dom.aiBrainPill.setAttribute("aria-label", `Active AI brain: ${label}. Click to switch.`);
  syncTopbarEnginePill();
}

export function syncLocalReadyBanner() {
  if (!dom.aiLocalReadyBanner) return;
  const state = getState();
  const first = state.discoveredLocalServers?.[0];
  const shouldShow = Boolean(
    first &&
      state.brain !== "local" &&
      !isActiveBrainReady() &&
      !state.ai.dismissedLocalBanner
  );
  dom.aiLocalReadyBanner.hidden = !shouldShow;
  if (shouldShow && dom.aiLocalReadyText) {
    const model = first.modelId || "Local Model";
    dom.aiLocalReadyText.textContent = `Local Neural AI Ready (${model}) — Switch to Local?`;
  }
}

export function syncContextBadge() {
  if (!dom.aiContextBadge) return;
  const state = getState();
  if (state.bundle?.manifest?.name) {
    dom.aiContextBadge.textContent = `Evolving: ${state.bundle.manifest.name}`;
    dom.aiContextBadge.hidden = false;
  } else {
    dom.aiContextBadge.hidden = true;
  }
}

export function syncUndoBars() {
  const state = getState();
  const snap = state.ai.undoSnapshot;
  const visible = Boolean(snap);
  const label = snap?.label
    ? `Applied: ${snap.label}`
    : "Last forge applied";

  if (dom.aiUndoBar) {
    dom.aiUndoBar.hidden = !visible;
    if (dom.aiUndoText) dom.aiUndoText.textContent = label;
  }
  if (dom.aiPanelUndoBar) {
    dom.aiPanelUndoBar.hidden = !visible;
    if (dom.aiPanelUndoText) dom.aiPanelUndoText.textContent = label;
  }
}

export function syncAiConnectionState() {
  syncBrainPill();
  syncLocalReadyBanner();
  syncContextBadge();
  syncUndoBars();
  if (!dom.aiEmptyState || !dom.aiConnectedState) return;
  const ctx = getResolvedBrainContext();
  const provider = resolveActiveProvider(ctx);
  const ready = isActiveBrainReady();
  const state = getState();

  dom.aiEmptyState.hidden = ready;
  dom.aiConnectedState.hidden = !ready;

  if (dom.aiPendingPromptNote) {
    if (!ready && state.ai.pendingPrompt) {
      dom.aiPendingPromptNote.textContent = `Queued prompt: "${state.ai.pendingPrompt.slice(0, 140)}" — connect an engine to start forging.`;
      dom.aiPendingPromptNote.hidden = false;
    } else {
      dom.aiPendingPromptNote.hidden = true;
    }
  }

  if (dom.aiSubmitBtn && !state.ai.running) {
    dom.aiSubmitBtn.disabled = !ready;
  }

  if (!ready && dom.aiEmptyTitle && dom.aiEmptyDesc) {
    if (!ctx.isOnline && !ctx.gemmaReady) {
      dom.aiEmptyTitle.textContent = "Offline — no cached model loaded";
      dom.aiEmptyDesc.textContent =
        "Open Offline Gemma 4 to import a local .litertlm file or configure an offline model. Zero fake replies.";
      if (dom.aiSigninPuterBtn) dom.aiSigninPuterBtn.hidden = true;
      if (dom.aiDownloadGemmaBtn) {
        dom.aiDownloadGemmaBtn.hidden = false;
        dom.aiDownloadGemmaBtn.textContent = "Open Offline Gemma 4";
      }
    } else if (provider === "local") {
      dom.aiEmptyTitle.textContent = "Start or detect a Local Neural AI server";
      dom.aiEmptyDesc.textContent =
        "No local server (llama-server, Ollama, or LM Studio) is active yet. Open Engine Settings → Advanced to scan.";
      if (dom.aiSigninPuterBtn) dom.aiSigninPuterBtn.hidden = !ctx.isOnline;
      if (dom.aiDownloadGemmaBtn) {
        dom.aiDownloadGemmaBtn.hidden = false;
        dom.aiDownloadGemmaBtn.textContent = "Open Offline Gemma 4";
      }
    } else if (provider === "custom") {
      dom.aiEmptyTitle.textContent = "Connect a custom AI endpoint";
      dom.aiEmptyDesc.textContent =
        "Add a Server URL and Model ID in Engine Settings → Advanced.";
      if (dom.aiSigninPuterBtn) dom.aiSigninPuterBtn.hidden = !ctx.isOnline;
      if (dom.aiDownloadGemmaBtn) {
        dom.aiDownloadGemmaBtn.hidden = false;
        dom.aiDownloadGemmaBtn.textContent = "Open Offline Gemma 4";
      }
    } else {
      dom.aiEmptyTitle.textContent = "Connect an AI brain to forge";
      dom.aiEmptyDesc.textContent =
        "Sign in with Puter to unlock free frontier AI online — or open Offline Gemma 4 E2B for local forging.";
      if (dom.aiSigninPuterBtn) dom.aiSigninPuterBtn.hidden = !ctx.isOnline;
      if (dom.aiDownloadGemmaBtn) {
        dom.aiDownloadGemmaBtn.hidden = false;
        dom.aiDownloadGemmaBtn.textContent = "Open Offline Gemma 4";
      }
    }
  }
}

export function setAiPanelOpen(open) {
  if (!dom.aiPanel || !dom.aiArchitectBtn) return;
  const state = getState();
  state.ai.open = Boolean(open);
  dom.aiPanel.dataset.open = String(state.ai.open);
  dom.aiPanel.inert = !state.ai.open;
  dom.aiArchitectBtn.setAttribute("aria-expanded", String(state.ai.open));
  if (dom.aiDrawerBackdrop) {
    dom.aiDrawerBackdrop.hidden = !state.ai.open;
  }

  if (state.ai.open) {
    syncAiConnectionState();
    if (dom.aiPromptInput && !dom.aiPromptInput.disabled) {
      requestAnimationFrame(() => dom.aiPromptInput.focus());
    }
  }
}

export function toggleAiPanel() {
  setAiPanelOpen(!getState().ai.open);
}

export function resetAiUiOnReset() {
  cancelActiveForge();
  const state = getState();
  state.ai.pendingForge = null;
  state.ai.timeline = [];
  if (dom.aiPreviewCard) {
    dom.aiPreviewCard.hidden = true;
    dom.aiPreviewCard.replaceChildren();
  }
  if (dom.aiClarificationCard) {
    dom.aiClarificationCard.hidden = true;
    dom.aiClarificationCard.replaceChildren();
  }
  if (dom.aiErrorCard) dom.aiErrorCard.hidden = true;
  if (dom.aiStepTracker) dom.aiStepTracker.hidden = true;
  if (dom.aiTimelineList) dom.aiTimelineList.replaceChildren();
  syncContextBadge();
  syncUndoBars();
}

function setRunningUi(running) {
  const state = getState();
  state.ai.running = running;
  if (dom.aiPromptInput) dom.aiPromptInput.disabled = running;
  if (dom.aiSubmitBtn) {
    dom.aiSubmitBtn.hidden = running;
    dom.aiSubmitBtn.disabled = running || !isActiveBrainReady();
  }
  if (dom.aiCancelBtn) {
    dom.aiCancelBtn.hidden = !running;
    dom.aiCancelBtn.disabled = !running;
  }
}

function clearTimeline() {
  getState().ai.timeline = [];
  if (dom.aiTimelineList) dom.aiTimelineList.replaceChildren();
  if (dom.aiStepSummaryCount) dom.aiStepSummaryCount.textContent = "0 steps";
  if (dom.aiStepSummaryLabel) dom.aiStepSummaryLabel.textContent = "Forge Activity";
  if (dom.aiStepTracker) dom.aiStepTracker.hidden = true;
}

function formatEventEntry(evt) {
  switch (evt?.type) {
    case "skill_loaded":
      return { icon: "📚", text: `Loaded skill: ${evt.name}`, kind: "skill" };
    case "file_written":
      return {
        icon: "📝",
        text: `${evt.status === "modified" ? "Updated" : "Wrote"} ${evt.path}`,
        kind: "file",
      };
    case "file_read":
      return { icon: "📖", text: `Read ${evt.path}`, kind: "file" };
    case "test_result": {
      const passed = Number(evt.passed ?? evt.summary?.passed ?? 0);
      const total = Number(evt.total ?? evt.summary?.total ?? 0);
      const ok = Boolean(evt.ok ?? (total > 0 && passed === total));
      return {
        icon: ok ? "🧪" : "⚠️",
        text: ok
          ? `Verified ${passed}/${total} tests in Worker`
          : `Tests: ${passed}/${total} passed in Worker`,
        kind: ok ? "verify-ok" : "repair",
      };
    }
    case "repair":
      return {
        icon: "🔧",
        text: `Fixing ${evt.message || evt.reason || "test failure"}`,
        kind: "repair",
      };
    case "provider_switched": {
      const fromName = formatProviderShortName(evt.from);
      const toName = formatProviderShortName(evt.to);
      const reason =
        evt.kind === "billing_exhausted"
          ? "out of credits"
          : evt.kind === "rate_limited"
            ? "rate limited"
            : evt.kind === "auth_expired"
              ? "auth expired"
              : evt.kind === "offline_network"
                ? "offline"
                : evt.reason || "unavailable";
      const modelSuffix = evt.to === "openrouter" ? " (openrouter/free)" : evt.model ? ` (${evt.model})` : "";
      const text = evt.message || `${fromName} ${reason} → switched to ${toName}${modelSuffix}`;
      return { icon: "↻", text, kind: "provider_switched" };
    }
    case "clarification":
      return { icon: "❓", text: "Waiting for your input…", kind: "status" };
    case "status":
      return { icon: "⚡", text: evt.message || evt.status || "Working…", kind: "status" };
    case "complete":
      return { icon: "✅", text: evt.summary || "Forge verified & ready to apply", kind: "verify-ok" };
    case "error":
      return { icon: "❌", text: evt.message || evt.error || "Error", kind: "error" };
    default:
      return null;
  }
}

function appendTimelineEntry(icon, text, kind = "status") {
  if (!dom.aiTimelineList || !dom.aiStepTracker) return;
  const state = getState();
  state.ai.timeline.push({ icon, text, kind });
  dom.aiStepTracker.hidden = false;

  const li = el("li", "ai-timeline-item");
  li.dataset.kind = kind;
  const iconSpan = el("span", "ai-timeline-icon", icon);
  iconSpan.setAttribute("aria-hidden", "true");
  const textSpan = el("span", "ai-timeline-text", text);
  li.append(iconSpan, textSpan);
  dom.aiTimelineList.appendChild(li);

  const count = state.ai.timeline.length;
  if (dom.aiStepSummaryCount) {
    dom.aiStepSummaryCount.textContent = `${count} ${count === 1 ? "step" : "steps"}`;
  }
  if (dom.aiStepSummaryLabel) {
    dom.aiStepSummaryLabel.textContent = text;
  }
  dom.aiTimelineList.scrollTop = dom.aiTimelineList.scrollHeight;
}

function showClarificationCard(questions) {
  return new Promise((resolve) => {
    if (!dom.aiClarificationCard || !Array.isArray(questions) || questions.length === 0) {
      resolve(null);
      return;
    }

    activeClarifyResolve = resolve;
    const answers = {};
    const card = dom.aiClarificationCard;
    card.replaceChildren();

    const head = el("div", "ai-clarification-head");
    head.appendChild(el("span", "ai-clarification-title", "Quick Clarification"));
    card.appendChild(head);

    const finalize = (value) => {
      if (activeClarifyResolve !== resolve) return;
      activeClarifyResolve = null;
      card.hidden = true;
      card.replaceChildren();
      resolve(value);
    };

    const inputs = [];
    for (const q of questions) {
      const qBlock = el("div", "ai-clarification-q");
      qBlock.appendChild(el("p", "ai-clarification-question", q.question));

      if (Array.isArray(q.options) && q.options.length > 0) {
        const chipsWrap = el("div", "ai-clarification-chips");
        for (const opt of q.options) {
          const chip = el("button", "ai-clarification-chip", opt);
          chip.type = "button";
          chip.addEventListener("click", () => {
            answers[q.id] = opt;
            if (questions.length === 1) {
              appendTimelineEntry("💬", `Selected: ${opt}`, "status");
              finalize({ [q.id]: opt });
            } else {
              for (const sibling of chipsWrap.querySelectorAll(".ai-clarification-chip")) {
                sibling.classList.toggle("is-selected", sibling === chip);
                sibling.setAttribute("aria-pressed", String(sibling === chip));
              }
            }
          });
          chipsWrap.appendChild(chip);
        }
        qBlock.appendChild(chipsWrap);
      }

      const inputRow = el("div", "ai-clarification-input-row");
      const textInput = el("input", "ai-clarification-input");
      textInput.type = "text";
      textInput.placeholder = "Or type your own answer…";
      textInput.setAttribute("aria-label", q.question);
      textInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const val = textInput.value.trim();
          if (val) {
            answers[q.id] = val;
            if (questions.length === 1) {
              appendTimelineEntry("💬", `Answered: ${val}`, "status");
              finalize({ [q.id]: val });
            }
          }
        }
      });
      inputs.push({ id: q.id, input: textInput });
      inputRow.appendChild(textInput);
      qBlock.appendChild(inputRow);
      card.appendChild(qBlock);
    }

    const actions = el("div", "ai-clarification-actions");
    const skipBtn = el("button", "secondary-btn ai-clarification-skip-btn", "Skip & use best defaults");
    skipBtn.type = "button";
    skipBtn.addEventListener("click", () => {
      appendTimelineEntry("⏭️", "Skipped clarification — using best defaults", "status");
      finalize(null);
    });

    const submitAnsBtn = el("button", "engine-btn-primary ai-clarification-skip-btn", "Send Answer");
    submitAnsBtn.type = "button";
    submitAnsBtn.addEventListener("click", () => {
      for (const { id, input } of inputs) {
        const val = input.value.trim();
        if (val) answers[id] = val;
      }
      const hasAny = Object.keys(answers).length > 0;
      appendTimelineEntry("💬", hasAny ? "Sent clarification answers" : "Using best defaults", "status");
      finalize(hasAny ? answers : null);
    });

    actions.append(skipBtn, submitAnsBtn);
    card.appendChild(actions);
    card.hidden = false;
    card.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  });
}

function renderDiffPreviewCard(result) {
  if (!dom.aiPreviewCard) return;
  const state = getState();
  state.ai.pendingForge = result;
  const card = dom.aiPreviewCard;
  card.replaceChildren();

  const head = el("div", "ai-preview-head");
  head.appendChild(el("span", "ai-preview-title", "Ready to Apply"));

  const passed = Number(result.testResults?.passed ?? 0);
  const total = Number(result.testResults?.total ?? 0);
  const okTests = total > 0 && passed === total;
  const badge = el(
    "span",
    "ai-tests-badge",
    total > 0 ? `${passed}/${total} tests passed` : "Worker verified"
  );
  badge.dataset.ok = String(okTests || total === 0);
  head.appendChild(badge);
  card.appendChild(head);

  if (result.summary) {
    card.appendChild(el("p", "ai-preview-explanation", result.summary));
  }

  const diffEntries = Array.isArray(result.diff) && result.diff.length > 0
    ? result.diff
    : computeFileDiff(state.vfs, result.stagingVfs);

  if (diffEntries.length > 0) {
    const diffWrap = el("div", "ai-preview-diff");
    for (const entry of diffEntries) {
      const row = el("div", "ai-diff-row");
      const statusLabel =
        entry.status === "deleted"
          ? "DEL"
          : entry.status === "modified"
            ? "MOD"
            : "ADD";
      const kindBadge = el("span", "ai-diff-badge", statusLabel);
      kindBadge.dataset.kind = entry.status || "added";
      const pathEl = el("span", "ai-diff-text", entry.path);
      row.append(kindBadge, pathEl);
      diffWrap.appendChild(row);
    }
    card.appendChild(diffWrap);
  }

  const actions = el("div", "ai-preview-actions");
  const applyBtn = el("button", "ai-apply-btn", "Apply to Workspace");
  applyBtn.type = "button";
  applyBtn.addEventListener("click", () => {
    const pending = state.ai.pendingForge;
    if (!pending) return;
    state.ai.pendingForge = null;
    card.hidden = true;
    card.replaceChildren();
    hooks.onApplyForge(pending);
    syncContextBadge();
    syncUndoBars();
  });

  const discardBtn = el("button", "secondary-btn ai-discard-btn", "Discard");
  discardBtn.type = "button";
  discardBtn.addEventListener("click", () => {
    state.ai.pendingForge = null;
    card.hidden = true;
    card.replaceChildren();
    appendTimelineEntry("🗑️", "Discarded forged changes — workspace untouched", "status");
    showToast("Forge changes discarded.", "info");
    setStatus("Ready", "ready");
  });

  actions.append(applyBtn, discardBtn);
  card.appendChild(actions);
  card.hidden = false;
  card.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
}

function showErrorCard(message, details = "", { exhaustedAll = false, title = "" } = {}) {
  if (!dom.aiErrorCard || !dom.aiErrorMessage) return;
  dom.aiErrorCard.dataset.kind = exhaustedAll ? "exhausted" : "error";
  if (dom.aiErrorTitle) {
    dom.aiErrorTitle.textContent = title || (exhaustedAll ? "All Connected Engines Unavailable" : "Forge Agent Status");
  }
  dom.aiErrorMessage.textContent = message;
  if (dom.aiErrorActions) dom.aiErrorActions.hidden = exhaustedAll;
  if (dom.aiExhaustedActions) dom.aiExhaustedActions.hidden = !exhaustedAll;
  if (dom.aiErrorDetailsWrap && dom.aiErrorDetails) {
    if (details) {
      dom.aiErrorDetails.textContent = details;
      dom.aiErrorDetailsWrap.hidden = false;
    } else {
      dom.aiErrorDetailsWrap.hidden = true;
    }
  }
  dom.aiErrorCard.hidden = false;
  dom.aiErrorCard.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
}

export function cancelActiveForge() {
  const state = getState();
  if (activeClarifyResolve) {
    const resolve = activeClarifyResolve;
    activeClarifyResolve = null;
    if (dom.aiClarificationCard) {
      dom.aiClarificationCard.hidden = true;
      dom.aiClarificationCard.replaceChildren();
    }
    resolve(null);
  }
  if (state.ai.abortController) {
    state.ai.abortController.abort();
    state.ai.abortController = null;
  }
  if (state.ai.running) {
    setRunningUi(false);
    appendTimelineEntry("🛑", "Forge cancelled by user", "status");
    setStatus("Forge cancelled", "ready");
    dom.aiPromptInput?.focus();
  }
}

export async function openForgeWithPrompt(promptText) {
  const clean = String(promptText ?? "").trim();
  if (clean && dom.aiPromptInput) {
    dom.aiPromptInput.value = clean;
  }
  getState().ai.lastPrompt = clean;
  setAiPanelOpen(true);

  if (!isActiveBrainReady()) {
    getState().ai.pendingPrompt = clean;
    syncAiConnectionState();
    return { ok: false, needsEngine: true };
  }

  getState().ai.pendingPrompt = "";
  return submitAiPrompt(clean);
}

async function submitAiPrompt(explicitPrompt) {
  const state = getState();
  if (state.ai.running) return null;

  const promptText = String(explicitPrompt ?? dom.aiPromptInput?.value ?? "").trim();
  if (!promptText) {
    dom.aiPromptInput?.focus();
    return null;
  }
  state.ai.lastPrompt = promptText;

  if (!isActiveBrainReady()) {
    state.ai.pendingPrompt = promptText;
    syncAiConnectionState();
    return { ok: false, needsEngine: true };
  }

  if (dom.aiErrorCard) dom.aiErrorCard.hidden = true;
  if (dom.aiPreviewCard) {
    dom.aiPreviewCard.hidden = true;
    dom.aiPreviewCard.replaceChildren();
  }
  clearTimeline();
  state.ai.pendingForge = null;

  const controller = new AbortController();
  state.ai.abortController = controller;
  setRunningUi(true);
  setStatus("Forging language…", "running");
  appendTimelineEntry(
    "⚡",
    state.bundle ? `Evolving ${state.bundle.manifest?.name || "language"}…` : "Starting Forge Agent…",
    "status"
  );

  try {
    const routerContext = getResolvedBrainContext();
    const result = await runForgeAgent({
      prompt: promptText,
      currentVfs: state.vfs || null,
      currentBundle: state.bundle || null,
      routerContext,
      mode: "auto",
      signal: controller.signal,
      onEvent: (evt) => {
        if (evt?.type === "provider_switched") {
          syncBrainPill();
          syncEngineHealthUI();
        }
        const entry = formatEventEntry(evt);
        if (entry) appendTimelineEntry(entry.icon, entry.text, entry.kind);
      },
      onClarify: (questions) => showClarificationCard(questions),
    });

    if (controller.signal.aborted || result?.aborted) {
      setStatus("Forge cancelled", "ready");
      return result;
    }

    if (result?.needsEngine) {
      state.ai.pendingPrompt = promptText;
      syncAiConnectionState();
      setStatus("Engine required", "warn");
      return result;
    }

    if (!result?.ok) {
      syncBrainPill();
      syncEngineHealthUI();
      if (result?.exhaustedAll) {
        const msg =
          result?.error ||
          "All configured AI engines are out of credits, rate limited, or offline. Switch to another engine below to continue.";
        showErrorCard(msg, result?.details || "", { exhaustedAll: true });
        setStatus("All engines exhausted", "warn");
        return result;
      }
      const msg = result?.error || "Forge Agent could not complete the language bundle.";
      showErrorCard(msg, result?.details || "");
      appendTimelineEntry("❌", msg, "error");
      setStatus("Forge failed", "error");
      showToast(msg, "error");
      return result;
    }

    renderDiffPreviewCard(result);
    setStatus("Review & apply", "ok");
    return result;
  } catch (err) {
    if (controller.signal.aborted) {
      setStatus("Forge cancelled", "ready");
      return { ok: false, aborted: true };
    }
    const msg = err?.message || "Unexpected error while forging language.";
    showErrorCard(msg, err?.stack || "");
    appendTimelineEntry("❌", msg, "error");
    setStatus("Forge failed", "error");
    return { ok: false, error: msg };
  } finally {
    if (state.ai.abortController === controller) {
      state.ai.abortController = null;
    }
    setRunningUi(false);
  }
}

export function initAiPanel(options = {}) {
  hooks = { ...hooks, ...options };

  dom.aiArchitectBtn = document.getElementById("ai-architect-btn");
  dom.aiPanel = document.getElementById("ai-architect-panel");
  dom.aiDrawerBackdrop = document.getElementById("ai-drawer-backdrop");
  dom.aiPanelCloseBtn = document.getElementById("ai-panel-close-btn");
  dom.aiBrainPill = document.getElementById("ai-brain-pill");
  dom.aiLocalReadyBanner = document.getElementById("ai-local-ready-banner");
  dom.aiLocalReadyText = document.getElementById("ai-local-ready-text");
  dom.aiSwitchLocalBtn = document.getElementById("ai-switch-local-btn");
  dom.aiLocalBannerDismiss = document.getElementById("ai-local-banner-dismiss");
  dom.aiEmptyState = document.getElementById("ai-empty-state");
  dom.aiEmptyTitle = document.getElementById("ai-empty-title");
  dom.aiEmptyDesc = document.getElementById("ai-empty-desc");
  dom.aiPendingPromptNote = document.getElementById("ai-pending-prompt-note");
  dom.aiSigninPuterBtn = document.getElementById("ai-signin-puter-btn");
  dom.aiDownloadGemmaBtn = document.getElementById("ai-download-gemma-btn");
  dom.aiConnectEngineBtn = document.getElementById("ai-connect-engine-btn");
  dom.aiConnectedState = document.getElementById("ai-connected-state");
  dom.aiContextBadge = document.getElementById("ai-context-badge");
  dom.aiPromptInput = document.getElementById("ai-prompt-input");
  dom.aiSubmitBtn = document.getElementById("ai-submit-btn");
  dom.aiCancelBtn = document.getElementById("ai-cancel-btn");
  dom.aiStepTracker = document.getElementById("ai-step-tracker");
  dom.aiStepSummaryLabel = document.getElementById("ai-step-summary-label");
  dom.aiStepSummaryCount = document.getElementById("ai-step-summary-count");
  dom.aiTimelineList = document.getElementById("ai-timeline-list");
  dom.aiClarificationCard = document.getElementById("ai-clarification-card");
  dom.aiPreviewCard = document.getElementById("ai-preview-card");
  dom.aiErrorCard = document.getElementById("ai-error-card");
  dom.aiErrorTitle = document.getElementById("ai-error-title");
  dom.aiErrorMessage = document.getElementById("ai-error-message");
  dom.aiErrorActions = document.getElementById("ai-error-actions");
  dom.aiExhaustedActions = document.getElementById("ai-exhausted-actions");
  dom.aiRecoverOpenRouterBtn = document.getElementById("ai-recover-openrouter-btn");
  dom.aiRecoverGemmaBtn = document.getElementById("ai-recover-gemma-btn");
  dom.aiRecoverEndpointsBtn = document.getElementById("ai-recover-endpoints-btn");
  dom.aiErrorDetailsWrap = document.getElementById("ai-error-details-wrap");
  dom.aiErrorDetails = document.getElementById("ai-error-details");
  dom.aiRetryBtn = document.getElementById("ai-retry-btn");
  dom.aiUndoBar = document.getElementById("ai-undo-bar");
  dom.aiUndoText = document.getElementById("ai-undo-text");
  dom.aiUndoBtn = document.getElementById("ai-undo-btn");
  dom.aiUndoDismiss = document.getElementById("ai-undo-dismiss");
  dom.aiPanelUndoBar = document.getElementById("ai-panel-undo-bar");
  dom.aiPanelUndoText = document.getElementById("ai-panel-undo-text");
  dom.aiPanelUndoBtn = document.getElementById("ai-panel-undo-btn");

  if (!dom.aiPanel || !dom.aiArchitectBtn) return;

  dom.aiArchitectBtn.addEventListener("click", toggleAiPanel);
  dom.aiPanelCloseBtn?.addEventListener("click", () => {
    setAiPanelOpen(false);
    dom.aiArchitectBtn.focus();
  });
  dom.aiDrawerBackdrop?.addEventListener("click", () => setAiPanelOpen(false));

  dom.aiBrainPill?.addEventListener("click", () => openEngineDrawer());
  dom.aiConnectEngineBtn?.addEventListener("click", () => openEngineDrawer());
  dom.aiSigninPuterBtn?.addEventListener("click", () => {
    handlePuterSignInDirect();
  });
  dom.aiDownloadGemmaBtn?.addEventListener("click", () => {
    openEngineDrawer("offline");
  });

  dom.aiRecoverOpenRouterBtn?.addEventListener("click", () => openEngineDrawer("online"));
  dom.aiRecoverGemmaBtn?.addEventListener("click", () => openEngineDrawer("offline"));
  dom.aiRecoverEndpointsBtn?.addEventListener("click", () => openEngineDrawer("advanced"));

  dom.aiSwitchLocalBtn?.addEventListener("click", () => {
    const state = getState();
    const first = state.discoveredLocalServers?.[0];
    if (!first) return;
    state.localServer = first;
    state.brain = "local";
    saveActiveBrain("local");
    emit("brain-changed", "local");
    syncAiConnectionState();
    showToast(`Switched to Local Neural AI (${first.modelId || first.baseUrl}).`, "success");
  });

  dom.aiLocalBannerDismiss?.addEventListener("click", () => {
    getState().ai.dismissedLocalBanner = true;
    syncLocalReadyBanner();
  });

  dom.aiSubmitBtn?.addEventListener("click", () => submitAiPrompt());
  dom.aiCancelBtn?.addEventListener("click", cancelActiveForge);
  dom.aiPromptInput?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      submitAiPrompt();
    }
  });
  dom.aiRetryBtn?.addEventListener("click", () => submitAiPrompt());

  const handleUndo = () => {
    hooks.onUndoForge();
    syncUndoBars();
    syncContextBadge();
  };
  dom.aiUndoBtn?.addEventListener("click", handleUndo);
  dom.aiPanelUndoBtn?.addEventListener("click", handleUndo);
  dom.aiUndoDismiss?.addEventListener("click", () => {
    if (dom.aiUndoBar) dom.aiUndoBar.hidden = true;
  });

  subscribe("engine-config-changed", syncAiConnectionState);
  subscribe("brain-changed", syncAiConnectionState);
  subscribe("network-changed", syncAiConnectionState);
  subscribe("local-servers-discovered", syncAiConnectionState);
  subscribe("bundle-changed", syncContextBadge);
  syncAiConnectionState();
}
