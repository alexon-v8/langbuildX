/**
 * langbuildX — Sandboxed Execution Runner
 * Runs compiled JS in a scoped strict-mode Function exposing only:
 *   __print, __step, __canvas, Math
 * Explicitly shadows browser globals (window, document, globalThis, self,
 * fetch, XMLHttpRequest, localStorage, sessionStorage, indexedDB, navigator,
 * location, Function). Note: `eval` is intentionally NOT in the strict-mode
 * parameter list because strict mode forbids naming a parameter `eval`.
 */

export const MAX_STEPS = 10000;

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

/**
 * Execute compiled JavaScript code inside the sandbox.
 * Returns:
 *   {
 *     ok: boolean,
 *     output: string[],
 *     commands: Array<object>,
 *     steps: number,
 *     durationMs: number,
 *     error: null | { line: number, message: string, kind: "step_limit" | "runtime" }
 *   }
 */
export function runInSandbox(compiledCode, options = {}) {
  const maxSteps = Number.isFinite(options.maxSteps) ? options.maxSteps : MAX_STEPS;
  const output = [];
  const commands = [];
  let steps = 0;

  const __print = (...args) => {
    output.push(args.map(formatValue).join(" "));
  };

  const __step = (line) => {
    steps += 1;
    if (steps > maxSteps) {
      throw new StepLimitError(line || 1, maxSteps);
    }
  };

  const __canvas = {
    clear() {
      commands.push({ type: "clear" });
    },
    circle(x, y, r, color = "#6ea8fe") {
      commands.push({ type: "circle", x: Number(x), y: Number(y), r: Number(r), color: String(color) });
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
    // Track current source line via __line inside generated code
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
      "window",
      "document",
      "globalThis",
      "self",
      "fetch",
      "XMLHttpRequest",
      "localStorage",
      "sessionStorage",
      "indexedDB",
      "navigator",
      "location",
      "Function",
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

let workerRequestSeq = 0;

/**
 * Execute compiled JavaScript asynchronously inside a dedicated Web Worker
 * with a hard timeout (calls worker.terminate() on hang).
 * Automatically falls back to synchronous runInSandbox() when Worker is unavailable (e.g. Node CLI).
 */
export function runInSandboxAsync(compiledCode, options = {}) {
  const maxSteps = Number.isFinite(options.maxSteps) ? options.maxSteps : MAX_STEPS;
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 3000;

  if (typeof Worker === "undefined") {
    return Promise.resolve(runInSandbox(compiledCode, { maxSteps }));
  }

  return new Promise((resolve) => {
    const id = ++workerRequestSeq;
    let settled = false;
    let timerId = null;
    let worker = null;

    const cleanup = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // Ignore termination errors during cleanup.
        }
        worker = null;
      }
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    try {
      worker = new Worker(new URL("./sandbox-worker.js", import.meta.url), { type: "module" });
    } catch (err) {
      // Fallback to synchronous sandbox if module Worker cannot be created in this environment.
      finish(runInSandbox(compiledCode, { maxSteps }));
      return;
    }

    timerId = setTimeout(() => {
      finish({
        ok: false,
        output: [],
        commands: [],
        steps: 0,
        durationMs: timeoutMs,
        error: {
          line: 1,
          message: `Execution timed out after ${timeoutMs}ms and the sandbox worker was terminated.`,
          kind: "step_limit",
        },
      });
    }, timeoutMs);

    worker.onmessage = ({ data }) => {
      if (!data || data.id !== id) return;
      finish({
        ok: Boolean(data.ok),
        output: Array.isArray(data.output) ? data.output : [],
        commands: Array.isArray(data.commands) ? data.commands : [],
        steps: Number.isFinite(data.steps) ? data.steps : 0,
        durationMs: Number.isFinite(data.durationMs) ? data.durationMs : 0,
        error: data.error ?? null,
      });
    };

    worker.onerror = (event) => {
      finish({
        ok: false,
        output: [],
        commands: [],
        steps: 0,
        durationMs: 0,
        error: {
          line: 1,
          message: event?.message || "Sandbox worker encountered an unexpected error.",
          kind: "runtime",
        },
      });
    };

    worker.postMessage({ id, compiledCode: String(compiledCode ?? ""), maxSteps });
  });
}

/**
 * Render captured 2D canvas commands onto a 320x240 HTMLCanvasElement.
 */
export function renderCanvasCommands(canvasEl, commands) {
  if (!canvasEl) return;
  const ctx = canvasEl.getContext("2d");
  if (!ctx) return;

  // Reset to clean dark surface
  ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
  ctx.fillStyle = "#0b0e14";
  ctx.fillRect(0, 0, canvasEl.width, canvasEl.height);

  for (const cmd of commands || []) {
    switch (cmd.type) {
      case "clear":
        ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
        ctx.fillStyle = "#0b0e14";
        ctx.fillRect(0, 0, canvasEl.width, canvasEl.height);
        break;
      case "circle":
        ctx.beginPath();
        ctx.arc(cmd.x, cmd.y, Math.max(0, cmd.r), 0, Math.PI * 2);
        ctx.fillStyle = cmd.color;
        ctx.fill();
        break;
      case "rect":
        ctx.fillStyle = cmd.color;
        ctx.fillRect(cmd.x, cmd.y, cmd.w, cmd.h);
        break;
      case "line":
        ctx.beginPath();
        ctx.moveTo(cmd.x1, cmd.y1);
        ctx.lineTo(cmd.x2, cmd.y2);
        ctx.strokeStyle = cmd.color;
        ctx.lineWidth = 2;
        ctx.stroke();
        break;
    }
  }
}
