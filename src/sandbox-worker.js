/**
 * langbuildX — Dedicated Web Worker Sandbox
 * Executes compiled user JS in an isolated worker context with zero DOM,
 * zero window, and zero Tauri internals.
 *
 * Protocol:
 *   Incoming message: { id, compiledCode, maxSteps }
 *   Outgoing message: { id, ok, output, commands, steps, durationMs, error }
 */

const DEFAULT_MAX_STEPS = 10000;

class StepLimitError extends Error {
  constructor(line, maxSteps) {
    super(`Stopped safely after ${maxSteps.toLocaleString()} steps (possible infinite loop at line ${line}).`);
    this.name = "StepLimitError";
    this.line = line;
    this.kind = "step_limit";
  }
}

function formatValue(val) {
  if (val === null) return "null";
  if (val === undefined) return "undefined";
  if (typeof val === "object") {
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  }
  return String(val);
}

function executeInWorker(compiledCode, maxSteps = DEFAULT_MAX_STEPS) {
  const limit = Number.isFinite(maxSteps) ? maxSteps : DEFAULT_MAX_STEPS;
  const output = [];
  const commands = [];
  let steps = 0;

  const __print = (...args) => {
    output.push(args.map(formatValue).join(" "));
  };

  const __step = (line) => {
    steps += 1;
    if (steps > limit) {
      throw new StepLimitError(line || 1, limit);
    }
  };

  const __canvas = {
    clear() {
      commands.push({ type: "clear" });
    },
    circle(x, y, r, color = "#6ea8fe") {
      commands.push({
        type: "circle",
        x: Number(x),
        y: Number(y),
        r: Number(r),
        color: String(color),
      });
    },
    rect(x, y, w, h, color = "#4ade80") {
      commands.push({
        type: "rect",
        x: Number(x),
        y: Number(y),
        w: Number(w),
        h: Number(h),
        color: String(color),
      });
    },
    line(x1, y1, x2, y2, color = "#fbbf24") {
      commands.push({
        type: "line",
        x1: Number(x1),
        y1: Number(y1),
        x2: Number(x2),
        y2: Number(y2),
        color: String(color),
      });
    },
  };

  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  let error = null;

  try {
    const wrapped = `"use strict";
let __line = 1;
try {
${compiledCode}
} catch (__err) {
  if (__err && __err.kind === "step_limit") throw __err;
  const e = new Error(__err && __err.message ? __err.message : String(__err));
  e.line = __line;
  e.kind = "runtime";
  throw e;
}`;

    // NOTE: Do NOT include `eval` in a strict-mode Function parameter list.
    // eslint-disable-next-line no-new-func
    const runner = new Function(
      "__print",
      "__step",
      "__canvas",
      "Math",
      "self",
      "globalThis",
      "fetch",
      "XMLHttpRequest",
      "importScripts",
      "WebSocket",
      "indexedDB",
      "navigator",
      "location",
      "Function",
      "postMessage",
      wrapped
    );

    runner(
      __print,
      __step,
      __canvas,
      Math,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    );
  } catch (err) {
    error = {
      line: err && Number.isFinite(err.line) ? err.line : 1,
      message: err && err.message ? err.message : String(err),
      kind: err && err.kind === "step_limit" ? "step_limit" : "runtime",
    };
  }

  const end = typeof performance !== "undefined" ? performance.now() : Date.now();
  const durationMs = Math.max(0, Math.round((end - start) * 10) / 10);

  return {
    ok: error === null,
    output,
    commands,
    steps,
    durationMs,
    error,
  };
}

self.onmessage = ({ data }) => {
  const id = data?.id ?? null;
  const compiledCode = typeof data?.compiledCode === "string" ? data.compiledCode : "";
  const maxSteps = data?.maxSteps;

  const result = executeInWorker(compiledCode, maxSteps);
  self.postMessage({ id, ...result });
};
