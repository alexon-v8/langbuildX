/**
 * langbuildX — Offline WebAudio Synthesizer & Beat Visualizer Runtime
 * Pure WebAudio API synthesis (zero external audio files).
 * Zero-dependency, offline ES2022 module.
 */

const STYLE_ID = "lbx-audio-runtime-style";

const NOTE_SEMITONES = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11
};

function ensureStyles() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.lbx-audio-root {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  color: var(--text-primary, #edf2f7);
  font-family: var(--font-ui, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
}
.lbx-audio-card {
  background: var(--bg-panel, #161a22);
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
  border-radius: var(--radius-card, 12px);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.lbx-audio-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.lbx-audio-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.lbx-audio-btn {
  appearance: none;
  border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.16));
  background: var(--bg-card, #1d222d);
  color: var(--text-primary, #edf2f7);
  font-size: 0.84rem;
  font-weight: 600;
  padding: 7px 14px;
  border-radius: var(--radius-ctrl, 8px);
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, opacity 140ms ease;
}
.lbx-audio-btn:hover:not(:disabled) {
  background: var(--bg-card-hover, #232937);
  border-color: var(--accent-blue, #6ea8fe);
}
.lbx-audio-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.lbx-audio-btn-play {
  background: rgba(74, 222, 128, 0.16);
  border-color: rgba(74, 222, 128, 0.42);
  color: var(--accent-green, #4ade80);
}
.lbx-audio-btn-play:hover:not(:disabled) {
  background: rgba(74, 222, 128, 0.25);
  border-color: var(--accent-green, #4ade80);
}
.lbx-audio-btn-stop {
  background: rgba(248, 113, 113, 0.14);
  border-color: rgba(248, 113, 113, 0.35);
  color: var(--accent-red, #f87171);
}
.lbx-audio-btn-stop:hover:not(:disabled) {
  background: rgba(248, 113, 113, 0.22);
  border-color: var(--accent-red, #f87171);
}
.lbx-audio-btn-loop[aria-pressed="true"] {
  background: rgba(110, 168, 254, 0.18);
  border-color: var(--accent-blue, #6ea8fe);
  color: var(--accent-blue, #6ea8fe);
}
.lbx-audio-badges {
  display: flex;
  align-items: center;
  gap: 8px;
}
.lbx-audio-badge {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.78rem;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--bg-card, #1d222d);
  color: var(--text-muted, #94a3b8);
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
}
.lbx-audio-badge-bpm {
  color: var(--accent-amber, #fbbf24);
  border-color: rgba(251, 191, 36, 0.28);
  background: rgba(251, 191, 36, 0.1);
}
.lbx-audio-note {
  font-size: 0.78rem;
  color: var(--text-muted, #94a3b8);
}
.lbx-audio-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(78px, 1fr));
  gap: 8px;
}
.lbx-audio-step {
  background: var(--bg-card, #1d222d);
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
  border-radius: var(--radius-ctrl, 8px);
  padding: 10px 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 62px;
  transition: transform 110ms ease, border-color 110ms ease, background 110ms ease, box-shadow 110ms ease;
}
.lbx-audio-step-type {
  font-size: 0.65rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted, #94a3b8);
}
.lbx-audio-step-label {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-primary, #edf2f7);
  text-align: center;
  word-break: break-word;
}
.lbx-audio-step-beats {
  font-size: 0.68rem;
  color: var(--text-muted, #94a3b8);
}
.lbx-audio-step[data-type="note"] { border-top: 2px solid var(--accent-blue, #6ea8fe); }
.lbx-audio-step[data-type="chord"] { border-top: 2px solid var(--accent-green, #4ade80); }
.lbx-audio-step[data-type="drum"] { border-top: 2px solid var(--accent-amber, #fbbf24); }
.lbx-audio-step[data-type="rest"] { border-top: 2px solid var(--text-muted, #94a3b8); opacity: 0.72; }
.lbx-audio-step.is-active {
  transform: translateY(-2px) scale(1.03);
  border-color: var(--accent-blue, #6ea8fe);
  background: rgba(110, 168, 254, 0.2);
  box-shadow: 0 0 0 2px rgba(110, 168, 254, 0.35), 0 6px 16px rgba(0, 0, 0, 0.3);
  opacity: 1;
}
.lbx-audio-step.is-active[data-type="chord"] {
  border-color: var(--accent-green, #4ade80);
  background: rgba(74, 222, 128, 0.18);
  box-shadow: 0 0 0 2px rgba(74, 222, 128, 0.32);
}
.lbx-audio-step.is-active[data-type="drum"] {
  border-color: var(--accent-amber, #fbbf24);
  background: rgba(251, 191, 36, 0.18);
  box-shadow: 0 0 0 2px rgba(251, 191, 36, 0.32);
}
.lbx-audio-empty {
  background: var(--bg-panel, #161a22);
  border: 1px dashed var(--border-strong, rgba(255, 255, 255, 0.16));
  border-radius: var(--radius-card, 12px);
  padding: 28px 20px;
  text-align: center;
  color: var(--text-muted, #94a3b8);
}
.lbx-audio-empty strong {
  display: block;
  color: var(--text-primary, #edf2f7);
  margin-bottom: 6px;
}
`;
  document.head.appendChild(style);
}

/**
 * Convert a note name (e.g. "C4", "F#4", "Bb3") or numeric Hz to frequency in Hz.
 */
function noteToFreq(pitch) {
  if (typeof pitch === "number" && Number.isFinite(pitch) && pitch > 0) {
    return pitch;
  }
  const str = String(pitch ?? "").trim();
  const numeric = Number(str);
  if (str !== "" && Number.isFinite(numeric) && numeric > 0) {
    return numeric;
  }
  const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(str);
  if (!m) return null;
  const letter = m[1].toUpperCase();
  const accidental = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  const octave = Number(m[3]);
  const semitone = NOTE_SEMITONES[letter];
  if (semitone === undefined || !Number.isFinite(octave)) return null;
  const midi = (octave + 1) * 12 + semitone + accidental;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function parsePitches(pitches) {
  if (Array.isArray(pitches)) return pitches;
  if (typeof pitches === "string") {
    return pitches
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function createNoiseBuffer(ctx, durationSec = 0.25) {
  const sampleRate = ctx.sampleRate || 44100;
  const frameCount = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, frameCount, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frameCount; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function triggerTone(ctx, freq, durationSec, peakGain = 0.22) {
  const now = ctx.currentTime;
  const dur = Math.max(0.06, durationSec);
  const attack = Math.min(0.015, dur * 0.15);
  const decay = Math.min(0.08, dur * 0.25);
  const release = Math.min(0.09, dur * 0.3);
  const sustainEnd = Math.max(now + attack + decay, now + dur - release);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, now);
  env.gain.linearRampToValueAtTime(peakGain, now + attack);
  env.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain * 0.65), now + attack + decay);
  env.gain.setValueAtTime(Math.max(0.001, peakGain * 0.65), sustainEnd);
  env.gain.exponentialRampToValueAtTime(0.0001, sustainEnd + release);
  env.connect(ctx.destination);

  const oscTri = ctx.createOscillator();
  oscTri.type = "triangle";
  oscTri.frequency.setValueAtTime(freq, now);

  const oscSin = ctx.createOscillator();
  oscSin.type = "sine";
  oscSin.frequency.setValueAtTime(freq, now);

  const mixSin = ctx.createGain();
  mixSin.gain.setValueAtTime(0.4, now);
  oscSin.connect(mixSin);

  oscTri.connect(env);
  mixSin.connect(env);

  oscTri.start(now);
  oscSin.start(now);
  oscTri.stop(sustainEnd + release + 0.02);
  oscSin.stop(sustainEnd + release + 0.02);
}

function triggerDrum(ctx, kind, noiseBuffer) {
  const now = ctx.currentTime;
  const k = String(kind || "kick").trim().toLowerCase();

  if (k === "snare") {
    // Filtered noise burst
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.setValueAtTime(1200, now);
    const nEnv = ctx.createGain();
    nEnv.gain.setValueAtTime(0.28, now);
    nEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(filter);
    filter.connect(nEnv);
    nEnv.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.18);

    // Short body tone
    const body = ctx.createOscillator();
    body.type = "triangle";
    body.frequency.setValueAtTime(185, now);
    body.frequency.exponentialRampToValueAtTime(95, now + 0.09);
    const bEnv = ctx.createGain();
    bEnv.gain.setValueAtTime(0.2, now);
    bEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    body.connect(bEnv);
    bEnv.connect(ctx.destination);
    body.start(now);
    body.stop(now + 0.12);
    return;
  }

  if (k === "hihat" || k === "hat" || k === "hh") {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.setValueAtTime(6800, now);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.16, now);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    src.connect(filter);
    filter.connect(env);
    env.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.075);
    return;
  }

  // Default: kick (pitch-swept sine)
  const osc = ctx.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(155, now);
  osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.42, now);
  env.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
  osc.connect(env);
  env.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.24);
}

/**
 * Mount the offline WebAudio synthesizer and beat visualizer inside containerEl.
 *
 * @param {HTMLElement} containerEl
 * @param {object} audioArtifact
 * @returns {{ destroy: () => void, stop: () => void }}
 */
export function mountAudioRuntime(containerEl, audioArtifact) {
  if (!containerEl) {
    return { destroy() {}, stop() {} };
  }
  ensureStyles();

  let destroyed = false;
  let playing = false;
  let timerId = null;
  let currentStep = -1;
  let audioCtx = null;
  let noiseBuffer = null;

  containerEl.innerHTML = "";

  const root = document.createElement("div");
  root.className = "lbx-audio-root";
  containerEl.appendChild(root);

  const events = Array.isArray(audioArtifact?.events) ? audioArtifact.events : [];
  const tempo = Math.max(30, Math.min(300, Number(audioArtifact?.tempo) || 120));
  let loopEnabled = Boolean(audioArtifact?.loop);

  if (events.length === 0) {
    const empty = document.createElement("div");
    empty.className = "lbx-audio-empty";
    const strong = document.createElement("strong");
    strong.textContent = "No audio events yet";
    const p = document.createElement("span");
    p.textContent = "Add note, chord, or drum commands and click Run to play your sequence.";
    empty.append(strong, p);
    root.appendChild(empty);
    return {
      stop() {},
      destroy() {
        destroyed = true;
        containerEl.innerHTML = "";
      }
    };
  }

  const card = document.createElement("div");
  card.className = "lbx-audio-card";

  // Toolbar
  const toolbar = document.createElement("div");
  toolbar.className = "lbx-audio-toolbar";

  const controls = document.createElement("div");
  controls.className = "lbx-audio-controls";

  const playBtn = document.createElement("button");
  playBtn.type = "button";
  playBtn.className = "lbx-audio-btn lbx-audio-btn-play";
  playBtn.dataset.action = "play";
  playBtn.textContent = "▶ Play";

  const stopBtn = document.createElement("button");
  stopBtn.type = "button";
  stopBtn.className = "lbx-audio-btn lbx-audio-btn-stop";
  stopBtn.dataset.action = "stop";
  stopBtn.textContent = "■ Stop";
  stopBtn.disabled = true;

  const loopBtn = document.createElement("button");
  loopBtn.type = "button";
  loopBtn.className = "lbx-audio-btn lbx-audio-btn-loop";
  loopBtn.dataset.action = "loop";
  loopBtn.setAttribute("aria-pressed", String(loopEnabled));
  loopBtn.textContent = loopEnabled ? "↻ Loop: On" : "↻ Loop: Off";

  controls.append(playBtn, stopBtn, loopBtn);

  const badges = document.createElement("div");
  badges.className = "lbx-audio-badges";

  const bpmBadge = document.createElement("span");
  bpmBadge.className = "lbx-audio-badge lbx-audio-badge-bpm";
  bpmBadge.textContent = `${tempo} BPM`;

  const stepBadge = document.createElement("span");
  stepBadge.className = "lbx-audio-badge";
  stepBadge.textContent = `${events.length} step${events.length === 1 ? "" : "s"}`;

  badges.append(bpmBadge, stepBadge);
  toolbar.append(controls, badges);
  card.appendChild(toolbar);

  const modeNote = document.createElement("div");
  modeNote.className = "lbx-audio-note";
  modeNote.hidden = true;
  card.appendChild(modeNote);

  // Beat visualizer grid
  const grid = document.createElement("div");
  grid.className = "lbx-audio-grid";

  const stepEls = events.map((ev, idx) => {
    const el = document.createElement("div");
    const type = ev?.type || "rest";
    el.className = "lbx-audio-step";
    el.dataset.type = type;
    el.dataset.index = String(idx);

    const typeSpan = document.createElement("span");
    typeSpan.className = "lbx-audio-step-type";
    typeSpan.textContent = type;

    const labelSpan = document.createElement("span");
    labelSpan.className = "lbx-audio-step-label";
    if (type === "note") {
      labelSpan.textContent = String(ev.pitch ?? "C4");
    } else if (type === "chord") {
      labelSpan.textContent = parsePitches(ev.pitches).join(" ");
    } else if (type === "drum") {
      labelSpan.textContent = String(ev.drum ?? "kick");
    } else {
      labelSpan.textContent = "—";
    }

    const beatsNum = Math.max(0.125, Number(ev?.beats) || 1);
    const beatsSpan = document.createElement("span");
    beatsSpan.className = "lbx-audio-step-beats";
    beatsSpan.textContent = `${beatsNum}b`;

    el.append(typeSpan, labelSpan, beatsSpan);
    grid.appendChild(el);
    return el;
  });

  card.appendChild(grid);
  root.appendChild(card);

  function setHighlight(idx) {
    if (currentStep >= 0 && stepEls[currentStep]) {
      stepEls[currentStep].classList.remove("is-active");
    }
    currentStep = idx;
    if (idx >= 0 && stepEls[idx]) {
      stepEls[idx].classList.add("is-active");
      stepBadge.textContent = `Step ${idx + 1} / ${events.length}`;
    } else {
      stepBadge.textContent = `${events.length} step${events.length === 1 ? "" : "s"}`;
    }
  }

  function unlockAudio() {
    if (audioCtx) {
      if (audioCtx.state === "suspended" && typeof audioCtx.resume === "function") {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    }
    if (typeof window === "undefined") return null;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) {
      modeNote.hidden = false;
      modeNote.textContent = "Visual beat mode (WebAudio unavailable in this environment).";
      return null;
    }
    try {
      audioCtx = new Ctor();
      noiseBuffer = createNoiseBuffer(audioCtx, 0.25);
      if (audioCtx.state === "suspended" && typeof audioCtx.resume === "function") {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    } catch {
      modeNote.hidden = false;
      modeNote.textContent = "Visual beat mode (WebAudio unavailable in this environment).";
      return null;
    }
  }

  function playEvent(ev, durationSec) {
    if (!audioCtx || audioCtx.state === "closed") return;
    try {
      const type = ev?.type || "rest";
      if (type === "note") {
        const freq = noteToFreq(ev.pitch);
        if (freq) triggerTone(audioCtx, freq, durationSec, 0.24);
      } else if (type === "chord") {
        const pitches = parsePitches(ev.pitches);
        const freqs = pitches.map(noteToFreq).filter(Boolean);
        if (freqs.length > 0) {
          const perVoice = 0.26 / Math.sqrt(freqs.length);
          for (const f of freqs) {
            triggerTone(audioCtx, f, durationSec, perVoice);
          }
        }
      } else if (type === "drum") {
        triggerDrum(audioCtx, ev.drum, noiseBuffer);
      }
    } catch {
      // Never crash visual playback if audio output fails
    }
  }

  function stop() {
    playing = false;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    setHighlight(-1);
    playBtn.disabled = false;
    stopBtn.disabled = true;
  }

  function scheduleStep(idx) {
    if (destroyed || !playing) return;
    if (idx >= events.length) {
      if (loopEnabled) {
        scheduleStep(0);
      } else {
        stop();
      }
      return;
    }

    const ev = events[idx];
    const beats = Math.max(0.125, Number(ev?.beats) || 1);
    const durationSec = beats * (60 / tempo);
    const durationMs = Math.max(60, Math.round(durationSec * 1000));

    setHighlight(idx);
    playEvent(ev, durationSec);

    timerId = setTimeout(() => {
      scheduleStep(idx + 1);
    }, durationMs);
  }

  playBtn.addEventListener("click", () => {
    if (destroyed || playing) return;
    unlockAudio();
    playing = true;
    playBtn.disabled = true;
    stopBtn.disabled = false;
    scheduleStep(0);
  });

  stopBtn.addEventListener("click", () => {
    stop();
  });

  loopBtn.addEventListener("click", () => {
    loopEnabled = !loopEnabled;
    loopBtn.setAttribute("aria-pressed", String(loopEnabled));
    loopBtn.textContent = loopEnabled ? "↻ Loop: On" : "↻ Loop: Off";
  });

  return {
    stop,
    destroy() {
      destroyed = true;
      stop();
      if (audioCtx && typeof audioCtx.close === "function") {
        audioCtx.close().catch(() => {});
        audioCtx = null;
      }
      containerEl.innerHTML = "";
    }
  };
}
