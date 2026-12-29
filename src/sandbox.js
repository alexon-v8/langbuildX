/**
 * langbuildX — Dynamic Bundle Sandbox Runner & Live Session Host (v2)
 * Executes untrusted language bundles (lang/compiler.js + lang/runtime.js)
 * inside an isolated Web Worker with hard timeout and 4 generic host primitives:
 *   1. host.print(...args) / host.log(level, msg)
 *   2. host.canvas (clear, rect, circle, line, poly, text, setStyle) + host.onTick(fn)
 *   3. host.audio (tone, noise, sequence)
 *   4. host.view(descriptor) + host.onAction(fn)
 *
 * Automatically falls back to synchronous shadowed strict-mode execution when
 * `typeof Worker === "undefined"` (e.g., Node.js CLI / test runners).
 */

export const MAX_STEPS = 10000;
export const MAX_TRACE = 2000;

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

function cloneJsonSafe(value) {
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === "string" || t === "number" || t === "boolean") return value;
  if (t === "function") return undefined;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

function cloneEnvValue(value) {
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === "number" || t === "boolean") return value;
  if (t === "string") return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  if (t === "function") return "[Function]";
  if (Array.isArray(value)) {
    return value.slice(0, 32).map((item) => {
      if (item === null || item === undefined) return item;
      const it = typeof item;
      if (it === "number" || it === "boolean") return item;
      if (it === "string") return item.length > 120 ? `${item.slice(0, 120)}…` : item;
      if (it === "function") return "[Function]";
      return cloneJsonSafe(item);
    });
  }
  return cloneJsonSafe(value);
}

function cloneEnvSnapshot(env) {
  const snap = {};
  if (!env || typeof env !== "object") return snap;
  const keys = Object.keys(env);
  for (let i = 0; i < keys.length && i < 128; i++) {
    const k = keys[i];
    snap[k] = cloneEnvValue(env[k]);
  }
  return snap;
}

function extractBindingNames(pattern) {
  const names = [];
  const trimmed = String(pattern || "").trim();
  if (!trimmed) return names;

  if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) {
    names.push(trimmed);
    return names;
  }

  const cleaned = trimmed
    .replace(/=\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^,}\]]+)/g, "")
    .replace(/\.\.\./g, "");

  if (trimmed.startsWith("{")) {
    const inner = cleaned.replace(/^\{|\}$/g, "");
    for (const part of inner.split(",")) {
      const p = part.trim();
      if (!p) continue;
      const colonIdx = p.indexOf(":");
      const target = colonIdx >= 0 ? p.slice(colonIdx + 1).trim() : p;
      if (/^[A-Za-z_$][\w$]*$/.test(target)) names.push(target);
    }
  } else if (trimmed.startsWith("[")) {
    const inner = cleaned.replace(/^\[|\]$/g, "");
    for (const part of inner.split(",")) {
      const p = part.trim();
      if (/^[A-Za-z_$][\w$]*$/.test(p)) names.push(p);
    }
  }

  return names;
}

/**
 * Line-anchored ES module export stripper.
 * Scans character-by-character so comments (//, /* *\/) and string/template
 * literals ('...', "...", `...`) are NEVER corrupted.
 *
 * Returns `{ code, exported }`.
 */
export function stripModuleExports(source) {
  const src = String(source ?? "");
  const len = src.length;
  const out = [];
  const bindings = [];
  let i = 0;
  let atLineStart = true;
  const templateBraceStack = [];

  const recordBinding = (local, exported) => {
    if (local && exported) {
      bindings.push({ local, exported });
    }
  };

  while (i < len) {
    const ch = src[i];
    const next = i + 1 < len ? src[i + 1] : "";

    // Single-line comment: // ...
    if (ch === "/" && next === "/") {
      const start = i;
      i += 2;
      while (i < len && src[i] !== "\n") i++;
      out.push(src.slice(start, i));
      if (i < len && src[i] === "\n") {
        out.push("\n");
        i++;
        atLineStart = true;
      }
      continue;
    }

    // Block comment: /* ... */
    if (ch === "/" && next === "*") {
      const start = i;
      i += 2;
      while (i < len && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") atLineStart = true;
        i++;
      }
      if (i < len) i += 2;
      out.push(src.slice(start, i));
      continue;
    }

    // Single- or double-quoted string literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      i++;
      while (i < len) {
        if (src[i] === "\\") {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      out.push(src.slice(start, i));
      atLineStart = false;
      continue;
    }

    // Template literal: `...`
    if (ch === "`") {
      const start = i;
      i++;
      while (i < len) {
        if (src[i] === "\\") {
          i += 2;
          continue;
        }
        if (src[i] === "$" && src[i + 1] === "{") {
          i += 2;
          templateBraceStack.push(0);
          break;
        }
        if (src[i] === "`") {
          i++;
          break;
        }
        i++;
      }
      out.push(src.slice(start, i));
      atLineStart = false;
      continue;
    }

    // Braces inside template literal `${ ... }`
    if (templateBraceStack.length > 0) {
      if (ch === "{") {
        templateBraceStack[templateBraceStack.length - 1]++;
      } else if (ch === "}") {
        const depth = templateBraceStack[templateBraceStack.length - 1];
        if (depth === 0) {
          templateBraceStack.pop();
          const start = i;
          i++;
          while (i < len) {
            if (src[i] === "\\") {
              i += 2;
              continue;
            }
            if (src[i] === "$" && src[i + 1] === "{") {
              i += 2;
              templateBraceStack.push(0);
              break;
            }
            if (src[i] === "`") {
              i++;
              break;
            }
            i++;
          }
          out.push(src.slice(start, i));
          atLineStart = false;
          continue;
        } else {
          templateBraceStack[templateBraceStack.length - 1]--;
        }
      }
    }

    if (ch === "\n") {
      out.push(ch);
      i++;
      atLineStart = true;
      continue;
    }
    if (ch === "\r") {
      out.push(ch);
      i++;
      continue;
    }
    if (atLineStart && (ch === " " || ch === "\t")) {
      out.push(ch);
      i++;
      continue;
    }

    // Line-anchored ES module export check
    if (
      atLineStart &&
      src.startsWith("export", i) &&
      (i + 6 >= len || !/[\w$]/.test(src[i + 6]))
    ) {
      const afterExport = src.slice(i + 6);

      // export { a, b as c }; (including multi-line blocks)
      const braceMatch = afterExport.match(/^[ \t]*\{([\s\S]*?)\}[ \t]*;?/);
      if (braceMatch) {
        const fullMatch = braceMatch[0];
        const inner = braceMatch[1];
        const cleanInner = inner
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\/\/[^\n]*/g, "");
        for (const item of cleanInner.split(",")) {
          const spec = item.trim();
          if (!spec) continue;
          const asMatch = spec.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
          if (asMatch) {
            recordBinding(asMatch[1], asMatch[2]);
          } else if (/^[A-Za-z_$][\w$]*$/.test(spec)) {
            recordBinding(spec, spec);
          }
        }
        const newlineCount = (fullMatch.match(/\n/g) || []).length;
        out.push(newlineCount > 0 ? "\n".repeat(newlineCount) : "");
        i += 6 + fullMatch.length;
        atLineStart = false;
        continue;
      }

      // export default function foo(...) / export default async function foo(...) / export default class Foo
      const defNamedMatch = afterExport.match(
        /^[ \t]+default[ \t]+((?:async[ \t]+)?function\*?[ \t]+([A-Za-z_$][\w$]*)|class[ \t]+([A-Za-z_$][\w$]*))/
      );
      if (defNamedMatch) {
        const name = defNamedMatch[2] || defNamedMatch[3];
        recordBinding(name, "default");
        const prefixMatch = afterExport.match(/^[ \t]+default[ \t]+/);
        i += 6 + prefixMatch[0].length;
        atLineStart = false;
        continue;
      }

      // export default <expr>
      const defExprMatch = afterExport.match(/^[ \t]+default[ \t]+/);
      if (defExprMatch) {
        out.push("const __default_export__ = ");
        recordBinding("__default_export__", "default");
        i += 6 + defExprMatch[0].length;
        atLineStart = false;
        continue;
      }

      // export async function foo / export function* foo / export function foo / export class Foo
      const declMatch = afterExport.match(
        /^[ \t]+((?:async[ \t]+)?function\*?|class)[ \t]+([A-Za-z_$][\w$]*)/
      );
      if (declMatch) {
        recordBinding(declMatch[2], declMatch[2]);
        const prefixLen = afterExport.match(/^[ \t]+/)[0].length;
        i += 6 + prefixLen;
        atLineStart = false;
        continue;
      }

      // export const|let|var name = ...
      const varMatch = afterExport.match(/^[ \t]+(const|let|var)[ \t]+([^=;\n]+?)(?=[ \t]*[=;])/);
      if (varMatch) {
        const names = extractBindingNames(varMatch[2]);
        for (const n of names) recordBinding(n, n);
        const prefixLen = afterExport.match(/^[ \t]+/)[0].length;
        i += 6 + prefixLen;
        atLineStart = false;
        continue;
      }
    }

    out.push(ch);
    i++;
    atLineStart = false;
  }

  let code = out.join("");
  const seen = new Set();
  const exported = [];
  const assignments = [];

  for (const { local, exported: expName } of bindings) {
    const key = `${expName}:${local}`;
    if (seen.has(key)) continue;
    seen.add(key);
    exported.push(expName);
    assignments.push(
      `try { if (typeof ${local} !== "undefined") module.exports[${JSON.stringify(expName)}] = ${local}; } catch (_) {}`
    );
  }

  if (assignments.length > 0) {
    code += `\n;\n${assignments.join("\n")}\n`;
  }

  return { code, exported };
}

function evaluateModule(sourceCode, label = "module") {
  const { code } = stripModuleExports(sourceCode);
  const wrapped = `"use strict";
const module = { exports: {} };
const exports = module.exports;
${code}
return module.exports;`;

  // NOTE: Do NOT include `eval` in a strict-mode Function parameter list.
  // eslint-disable-next-line no-new-func
  const factory = new Function(
    "self",
    "globalThis",
    "window",
    "document",
    "__TAURI_INTERNALS__",
    "fetch",
    "XMLHttpRequest",
    "importScripts",
    "WebSocket",
    "indexedDB",
    "navigator",
    "location",
    "localStorage",
    "sessionStorage",
    "Function",
    "postMessage",
    wrapped
  );

  try {
    return factory(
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
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    );
  } catch (err) {
    const e = new Error(`[${label}] ${err && err.message ? err.message : String(err)}`);
    e.line = err && Number.isFinite(err.line) ? err.line : 1;
    e.kind = "runtime";
    throw e;
  }
}

function resolveCompileFn(compilerExports) {
  if (!compilerExports) return null;
  if (typeof compilerExports.compile === "function") return compilerExports.compile;
  if (typeof compilerExports.default === "function") return compilerExports.default;
  if (compilerExports.default && typeof compilerExports.default.compile === "function") {
    return compilerExports.default.compile;
  }
  return null;
}

function resolveCreateRuntimeFn(runtimeExports) {
  if (!runtimeExports) return null;
  if (typeof runtimeExports.createRuntime === "function") return runtimeExports.createRuntime;
  if (typeof runtimeExports.default === "function") return runtimeExports.default;
  if (runtimeExports.default && typeof runtimeExports.default.createRuntime === "function") {
    return runtimeExports.default.createRuntime;
  }
  return null;
}

function createHostContext(maxSteps = MAX_STEPS, options = {}) {
  const limit = Number.isFinite(maxSteps) && maxSteps > 0 ? maxSteps : MAX_STEPS;
  const debug = Boolean(options && options.debug);
  const initialEnv = options && options.initialEnv && typeof options.initialEnv === "object"
    ? options.initialEnv
    : null;

  let steps = 0;
  let output = [];
  let logs = [];
  let canvasCommands = [];
  let audioCommands = [];
  let views = [];
  const trace = [];
  const __env = Object.create(null);
  if (initialEnv) {
    Object.assign(__env, initialEnv);
  }

  let tickCallback = null;
  let actionCallback = null;
  let stopped = false;

  const resetFrameBuffers = () => {
    output = [];
    logs = [];
    canvasCommands = [];
    audioCommands = [];
    views = [];
    steps = 0;
  };

  const stepGuard = (line) => {
    steps += 1;
    if (steps > limit) {
      throw new StepLimitError(line || 1, limit);
    }
  };

  const recordTrace = (line, envOverride) => {
    if (!debug || trace.length >= MAX_TRACE) return;
    trace.push({
      step: steps,
      line: Number(line) || 1,
      envSnapshot: cloneEnvSnapshot(envOverride || __env),
      outputLen: output.length,
      canvasLen: canvasCommands.length,
    });
  };

  const host = {
    print(...args) {
      output.push(args.map(formatValue).join(" "));
    },
    log(level, msg) {
      logs.push({
        level: String(level || "info"),
        msg: formatValue(msg),
      });
    },
    canvas: {
      clear() {
        canvasCommands.push({ type: "clear" });
      },
      rect(x, y, w, h, color) {
        const cmd = { type: "rect", x: Number(x), y: Number(y), w: Number(w), h: Number(h) };
        if (color !== undefined) cmd.color = String(color);
        canvasCommands.push(cmd);
      },
      circle(x, y, r, color) {
        const cmd = { type: "circle", x: Number(x), y: Number(y), r: Number(r) };
        if (color !== undefined) cmd.color = String(color);
        canvasCommands.push(cmd);
      },
      line(x1, y1, x2, y2, color) {
        const cmd = {
          type: "line",
          x1: Number(x1),
          y1: Number(y1),
          x2: Number(x2),
          y2: Number(y2),
        };
        if (color !== undefined) cmd.color = String(color);
        canvasCommands.push(cmd);
      },
      poly(points, color) {
        const pts = Array.isArray(points)
          ? points.map((p) =>
              Array.isArray(p)
                ? [Number(p[0]), Number(p[1])]
                : { x: Number(p?.x), y: Number(p?.y) }
            )
          : [];
        const cmd = { type: "poly", points: pts };
        if (color !== undefined) cmd.color = String(color);
        canvasCommands.push(cmd);
      },
      text(x, y, str, color, size) {
        const cmd = { type: "text", x: Number(x), y: Number(y), text: formatValue(str) };
        if (color !== undefined) cmd.color = String(color);
        if (size !== undefined && Number.isFinite(Number(size))) cmd.size = Number(size);
        canvasCommands.push(cmd);
      },
      setStyle(opts) {
        canvasCommands.push({ type: "style", opts: cloneJsonSafe(opts) || {} });
      },
    },
    onTick(fn) {
      if (typeof fn === "function") {
        tickCallback = fn;
      }
    },
    audio: {
      tone(freq = 440, durationMs = 200, wave = "sine", gain = 0.25) {
        audioCommands.push({
          type: "tone",
          freq: Number.isFinite(Number(freq)) ? Number(freq) : 440,
          durationMs: Number.isFinite(Number(durationMs)) ? Number(durationMs) : 200,
          wave: String(wave || "sine"),
          gain: Number.isFinite(Number(gain)) ? Number(gain) : 0.25,
        });
      },
      noise(durationMs = 100, gain = 0.2) {
        audioCommands.push({
          type: "noise",
          durationMs: Number.isFinite(Number(durationMs)) ? Number(durationMs) : 100,
          gain: Number.isFinite(Number(gain)) ? Number(gain) : 0.2,
        });
      },
      sequence(events) {
        audioCommands.push({
          type: "sequence",
          events: Array.isArray(events) ? cloneJsonSafe(events) : [],
        });
      },
    },
    view(descriptor) {
      if (descriptor && typeof descriptor === "object") {
        views.push(cloneJsonSafe(descriptor));
      }
    },
    onAction(fn) {
      if (typeof fn === "function") {
        actionCallback = fn;
      }
    },
    step: stepGuard,
    trace: recordTrace,
  };

  return {
    host,
    __env,
    __step: stepGuard,
    __trace: recordTrace,
    getOutput: () => output,
    getLogs: () => logs,
    getCanvasCommands: () => canvasCommands,
    getAudioCommands: () => audioCommands,
    getViews: () => views,
    getTrace: () => trace,
    getSteps: () => steps,
    getFinalEnv: () => cloneEnvSnapshot(__env),
    hasTick: () => typeof tickCallback === "function" && !stopped,
    hasAction: () => typeof actionCallback === "function" && !stopped,
    runTick(dt, input) {
      resetFrameBuffers();
      if (stopped || typeof tickCallback !== "function") {
        return {
          ok: true,
          canvasCommands,
          audioCommands,
          views,
          output,
          logs,
          steps,
          error: null,
        };
      }
      let error = null;
      try {
        tickCallback(dt, input);
      } catch (err) {
        error = {
          line: err && Number.isFinite(err.line) ? err.line : 1,
          message: err && err.message ? err.message : String(err),
          kind: err && err.kind === "step_limit" ? "step_limit" : "runtime",
        };
      }
      return {
        ok: error === null,
        canvasCommands,
        audioCommands,
        views,
        output,
        logs,
        steps,
        error,
      };
    },
    runAction(actionId) {
      resetFrameBuffers();
      if (stopped || typeof actionCallback !== "function") {
        return {
          ok: true,
          canvasCommands,
          audioCommands,
          views,
          output,
          logs,
          steps,
          error: null,
        };
      }
      let error = null;
      try {
        actionCallback(actionId);
      } catch (err) {
        error = {
          line: err && Number.isFinite(err.line) ? err.line : 1,
          message: err && err.message ? err.message : String(err),
          kind: err && err.kind === "step_limit" ? "step_limit" : "runtime",
        };
      }
      return {
        ok: error === null,
        canvasCommands,
        audioCommands,
        views,
        output,
        logs,
        steps,
        error,
      };
    },
    stop() {
      stopped = true;
      tickCallback = null;
      actionCallback = null;
    },
  };
}

function executeCompiledCode(compiledCode, runtime, ctx) {
  const preparedCode = String(compiledCode ?? "").replace(
    /^\s*const __env = Object\.create\(null\);/,
    "/* __env provided by sandbox */"
  );

  const wrapped = `"use strict";
let __line = 1;
let __pipe = null;
try {
${preparedCode}
} catch (__err) {
  if (__err && __err.kind === "step_limit") throw __err;
  const e = new Error(__err && __err.message ? __err.message : String(__err));
  e.line = __line;
  e.kind = "runtime";
  throw e;
}`;

  // eslint-disable-next-line no-new-func
  const runner = new Function(
    "host",
    "runtime",
    "rt",
    "__print",
    "__step",
    "__trace",
    "__env",
    "Math",
    "self",
    "globalThis",
    "window",
    "document",
    "__TAURI_INTERNALS__",
    "fetch",
    "XMLHttpRequest",
    "importScripts",
    "WebSocket",
    "indexedDB",
    "navigator",
    "location",
    "localStorage",
    "sessionStorage",
    "Function",
    "postMessage",
    wrapped
  );

  runner(
    ctx.host,
    runtime,
    runtime,
    ctx.host.print,
    ctx.__step,
    ctx.__trace,
    ctx.__env,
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
    undefined,
    undefined,
    undefined,
    undefined,
    undefined
  );
}

/**
 * Compile a source program using a dynamic bundle's compilerCode synchronously.
 */
export function compileBundleSync({ compilerCode = "", source = "", options = {} } = {}) {
  try {
    const compilerExports = evaluateModule(compilerCode, "lang/compiler.js");
    const compileFn = resolveCompileFn(compilerExports);
    if (!compileFn) {
      return {
        ok: false,
        code: "",
        tokens: [],
        ast: [],
        lineMap: [],
        error: { line: 1, message: "lang/compiler.js must export a compile(source, options) function.", kind: "compile" },
      };
    }
    const res = compileFn(String(source ?? ""), options && typeof options === "object" ? options : {});
    if (!res || typeof res !== "object") {
      return {
        ok: false,
        code: "",
        tokens: [],
        ast: [],
        lineMap: [],
        error: { line: 1, message: "compile() must return an object { ok, code, tokens, ast, lineMap, error }.", kind: "compile" },
      };
    }
    return {
      ok: Boolean(res.ok),
      code: typeof res.code === "string" ? res.code : "",
      tokens: Array.isArray(res.tokens) ? cloneJsonSafe(res.tokens) || [] : [],
      ast: Array.isArray(res.ast) ? cloneJsonSafe(res.ast) || [] : [],
      lineMap: Array.isArray(res.lineMap) ? cloneJsonSafe(res.lineMap) || [] : [],
      error: res.error ? cloneJsonSafe(res.error) : null,
    };
  } catch (err) {
    return {
      ok: false,
      code: "",
      tokens: [],
      ast: [],
      lineMap: [],
      error: {
        line: err && Number.isFinite(err.line) ? err.line : 1,
        message: err && err.message ? err.message : String(err),
        kind: "compile",
      },
    };
  }
}

function emptyRunResult(error = null, durationMs = 0) {
  return {
    ok: error === null,
    output: [],
    logs: [],
    canvasCommands: [],
    audioCommands: [],
    views: [],
    hasTick: false,
    hasAction: false,
    steps: 0,
    durationMs,
    trace: [],
    finalEnv: {},
    error,
  };
}

function runBundleSyncInternal({
  compilerCode = "",
  runtimeCode = "",
  source = "",
  options = {},
  maxSteps = MAX_STEPS,
  debug = false,
  initialEnv = null,
} = {}) {
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  const compiled = compileBundleSync({ compilerCode, source, options });

  if (!compiled.ok) {
    const end = typeof performance !== "undefined" ? performance.now() : Date.now();
    return {
      result: emptyRunResult(compiled.error, Math.max(0, Math.round((end - start) * 10) / 10)),
      ctx: null,
    };
  }

  const ctx = createHostContext(maxSteps, { debug, initialEnv });
  let error = null;

  try {
    let runtime = null;
    if (typeof runtimeCode === "string" && runtimeCode.trim()) {
      const runtimeExports = evaluateModule(runtimeCode, "lang/runtime.js");
      const createRuntimeFn = resolveCreateRuntimeFn(runtimeExports);
      if (createRuntimeFn) {
        runtime = createRuntimeFn(ctx.host);
      }
    }
    executeCompiledCode(compiled.code, runtime, ctx);
  } catch (err) {
    error = {
      line: err && Number.isFinite(err.line) ? err.line : 1,
      message: err && err.message ? err.message : String(err),
      kind: err && err.kind === "step_limit" ? "step_limit" : "runtime",
    };
  }

  const end = typeof performance !== "undefined" ? performance.now() : Date.now();
  const durationMs = Math.max(0, Math.round((end - start) * 10) / 10);
  const hasTick = error === null && ctx.hasTick();
  const hasAction = error === null && ctx.hasAction();

  return {
    result: {
      ok: error === null,
      output: ctx.getOutput(),
      logs: ctx.getLogs(),
      canvasCommands: ctx.getCanvasCommands(),
      audioCommands: ctx.getAudioCommands(),
      views: ctx.getViews(),
      hasTick,
      hasAction,
      steps: ctx.getSteps(),
      durationMs,
      trace: ctx.getTrace(),
      finalEnv: ctx.getFinalEnv(),
      error,
    },
    ctx: hasTick || hasAction ? ctx : null,
  };
}

/**
 * Compile and run a dynamic language bundle synchronously using the exact
 * same stripModuleExports() + shadowed strict-mode Function logic as the worker.
 */
export function runBundleSync(args = {}) {
  const { result } = runBundleSyncInternal(args);
  return result;
}

function normalizeWorkerRunResult(data) {
  return {
    ok: Boolean(data?.ok),
    output: Array.isArray(data?.output) ? data.output : [],
    logs: Array.isArray(data?.logs) ? data.logs : [],
    canvasCommands: Array.isArray(data?.canvasCommands) ? data.canvasCommands : [],
    audioCommands: Array.isArray(data?.audioCommands) ? data.audioCommands : [],
    views: Array.isArray(data?.views) ? data.views : [],
    hasTick: Boolean(data?.hasTick),
    hasAction: Boolean(data?.hasAction),
    steps: Number.isFinite(data?.steps) ? data.steps : 0,
    durationMs: Number.isFinite(data?.durationMs) ? data.durationMs : 0,
    trace: Array.isArray(data?.trace) ? data.trace : [],
    finalEnv: data?.finalEnv && typeof data.finalEnv === "object" ? data.finalEnv : {},
    error: data?.error ?? null,
  };
}

function normalizeFrameResult(data) {
  return {
    ok: Boolean(data?.ok),
    canvasCommands: Array.isArray(data?.canvasCommands) ? data.canvasCommands : [],
    audioCommands: Array.isArray(data?.audioCommands) ? data.audioCommands : [],
    views: Array.isArray(data?.views) ? data.views : [],
    output: Array.isArray(data?.output) ? data.output : [],
    logs: Array.isArray(data?.logs) ? data.logs : [],
    steps: Number.isFinite(data?.steps) ? data.steps : 0,
    error: data?.error ?? null,
  };
}

let workerRequestSeq = 0;

/**
 * One-shot async execution inside a dedicated Web Worker with a hard
 * worker.terminate() timeout. Falls back to runBundleSync() when Worker
 * is unavailable (e.g., Node.js CLI tests).
 */
export function runBundleAsync({
  compilerCode = "",
  runtimeCode = "",
  source = "",
  options = {},
  maxSteps = MAX_STEPS,
  timeoutMs = 3000,
  debug = false,
  initialEnv = null,
} = {}) {
  const limit = Number.isFinite(maxSteps) ? maxSteps : MAX_STEPS;
  const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 3000;

  if (typeof Worker === "undefined") {
    return Promise.resolve(
      runBundleSync({ compilerCode, runtimeCode, source, options, maxSteps: limit, debug, initialEnv })
    );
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
    } catch {
      finish(
        runBundleSync({ compilerCode, runtimeCode, source, options, maxSteps: limit, debug, initialEnv })
      );
      return;
    }

    timerId = setTimeout(() => {
      finish(
        emptyRunResult(
          {
            line: 1,
            message: `Execution timed out after ${timeout}ms and the sandbox worker was terminated.`,
            kind: "step_limit",
          },
          timeout
        )
      );
    }, timeout);

    worker.onmessage = ({ data }) => {
      if (!data || data.id !== id) return;
      finish(normalizeWorkerRunResult(data));
    };

    worker.onerror = (event) => {
      finish(
        emptyRunResult({
          line: 1,
          message: event?.message || "Sandbox worker encountered an unexpected error.",
          kind: "runtime",
        })
      );
    };

    worker.postMessage({
      id,
      type: "run",
      compilerCode: String(compilerCode ?? ""),
      runtimeCode: String(runtimeCode ?? ""),
      source: String(source ?? ""),
      options: options && typeof options === "object" ? options : {},
      maxSteps: limit,
      debug: Boolean(debug),
      initialEnv: initialEnv && typeof initialEnv === "object" ? initialEnv : null,
    });
  });
}

/**
 * Create a live worker session that stays alive when `hasTick` or `hasAction`
 * is true, and terminates cleanly on Stop / Restart / unmount.
 *
 * Methods: { compile(args), run(args), tick(dt, input), action(actionId), stop(), terminate(), onFrame(cb) }
 */
export function createSandboxSession() {
  let worker = null;
  let syncCtx = null;
  let alive = false;
  let pending = new Map();
  let frameListeners = new Set();

  const emitFrame = (frame) => {
    for (const cb of frameListeners) {
      try {
        cb(frame);
      } catch {
        // Isolate frame listener errors from session state.
      }
    }
  };

  const rejectAllPending = (fallbackResult) => {
    const entries = [...pending.values()];
    pending.clear();
    for (const item of entries) {
      if (item.timerId !== null) clearTimeout(item.timerId);
      item.resolve(fallbackResult);
    }
  };

  const killWorker = () => {
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // Ignore termination errors.
      }
      worker = null;
    }
    alive = false;
    if (syncCtx) {
      syncCtx.stop();
      syncCtx = null;
    }
  };

  const ensureWorker = () => {
    if (worker) return worker;
    if (typeof Worker === "undefined") return null;
    try {
      const w = new Worker(new URL("./sandbox-worker.js", import.meta.url), { type: "module" });
      w.onmessage = ({ data }) => {
        if (!data || typeof data !== "object") return;
        const entry = pending.get(data.id);
        if (!entry) return;
        pending.delete(data.id);
        if (entry.timerId !== null) clearTimeout(entry.timerId);

        if (data.type === "compiled") {
          entry.resolve({
            ok: Boolean(data.ok),
            code: typeof data.code === "string" ? data.code : "",
            tokens: Array.isArray(data.tokens) ? data.tokens : [],
            ast: Array.isArray(data.ast) ? data.ast : [],
            lineMap: Array.isArray(data.lineMap) ? data.lineMap : [],
            error: data.error ?? null,
          });
        } else if (data.type === "result") {
          const normalized = normalizeWorkerRunResult(data);
          alive = normalized.hasTick || normalized.hasAction;
          if (!alive) {
            killWorker();
          }
          entry.resolve(normalized);
        } else if (data.type === "tick-result" || data.type === "action-result") {
          const frame = normalizeFrameResult(data);
          emitFrame(frame);
          entry.resolve(frame);
        } else {
          entry.resolve(data);
        }
      };

      w.onerror = (event) => {
        const msg = event?.message || "Sandbox worker encountered an unexpected error.";
        killWorker();
        rejectAllPending(emptyRunResult({ line: 1, message: msg, kind: "runtime" }));
      };

      worker = w;
      return w;
    } catch {
      return null;
    }
  };

  const sendMessage = (payload, timeoutMs = 0, onTimeout = null) => {
    const w = ensureWorker();
    if (!w) return null;
    const id = ++workerRequestSeq;
    return new Promise((resolve) => {
      let timerId = null;
      if (timeoutMs > 0) {
        timerId = setTimeout(() => {
          pending.delete(id);
          killWorker();
          resolve(onTimeout ? onTimeout() : emptyRunResult({
            line: 1,
            message: `Execution timed out after ${timeoutMs}ms and the sandbox worker was terminated.`,
            kind: "step_limit",
          }, timeoutMs));
        }, timeoutMs);
      }
      pending.set(id, { resolve, timerId });
      w.postMessage({ ...payload, id });
    });
  };

  return {
    compile({ compilerCode = "", source = "", options = {} } = {}) {
      const p = sendMessage({
        type: "compile",
        compilerCode: String(compilerCode ?? ""),
        source: String(source ?? ""),
        options: options && typeof options === "object" ? options : {},
      }, 3000, () => ({
        ok: false,
        code: "",
        tokens: [],
        ast: [],
        lineMap: [],
        error: { line: 1, message: "Compile timed out.", kind: "compile" },
      }));
      if (p) return p;
      return Promise.resolve(compileBundleSync({ compilerCode, source, options }));
    },

    run({
      compilerCode = "",
      runtimeCode = "",
      source = "",
      options = {},
      maxSteps = MAX_STEPS,
      timeoutMs = 3000,
      debug = false,
      initialEnv = null,
    } = {}) {
      // Stop any previous active session before starting a fresh run
      if (syncCtx) {
        syncCtx.stop();
        syncCtx = null;
      }
      const limit = Number.isFinite(maxSteps) ? maxSteps : MAX_STEPS;
      const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 3000;

      const p = sendMessage(
        {
          type: "run",
          compilerCode: String(compilerCode ?? ""),
          runtimeCode: String(runtimeCode ?? ""),
          source: String(source ?? ""),
          options: options && typeof options === "object" ? options : {},
          maxSteps: limit,
          debug: Boolean(debug),
          initialEnv: initialEnv && typeof initialEnv === "object" ? initialEnv : null,
        },
        timeout,
        () => emptyRunResult(
          {
            line: 1,
            message: `Execution timed out after ${timeout}ms and the sandbox worker was terminated.`,
            kind: "step_limit",
          },
          timeout
        )
      );
      if (p) return p;

      // Sync fallback (Node.js / no Worker)
      const { result, ctx } = runBundleSyncInternal({
        compilerCode,
        runtimeCode,
        source,
        options,
        maxSteps: limit,
        debug,
        initialEnv,
      });
      syncCtx = ctx;
      alive = Boolean(ctx);
      return Promise.resolve(result);
    },

    tick(dt = 16.67, input = {}) {
      if (worker && alive) {
        return sendMessage(
          { type: "tick", dt, input },
          1000,
          () => ({
            ok: false,
            canvasCommands: [],
            audioCommands: [],
            views: [],
            output: [],
            logs: [],
            steps: 0,
            error: { line: 1, message: "Tick timed out and worker was terminated.", kind: "step_limit" },
          })
        );
      }
      if (syncCtx && alive) {
        const frame = syncCtx.runTick(dt, input);
        emitFrame(frame);
        return Promise.resolve(frame);
      }
      return Promise.resolve({
        ok: true,
        canvasCommands: [],
        audioCommands: [],
        views: [],
        output: [],
        logs: [],
        steps: 0,
        error: null,
      });
    },

    action(actionId) {
      if (worker && alive) {
        return sendMessage(
          { type: "action", actionId },
          2000,
          () => ({
            ok: false,
            canvasCommands: [],
            audioCommands: [],
            views: [],
            output: [],
            logs: [],
            steps: 0,
            error: { line: 1, message: "Action timed out and worker was terminated.", kind: "step_limit" },
          })
        );
      }
      if (syncCtx && alive) {
        const frame = syncCtx.runAction(actionId);
        emitFrame(frame);
        return Promise.resolve(frame);
      }
      return Promise.resolve({
        ok: true,
        canvasCommands: [],
        audioCommands: [],
        views: [],
        output: [],
        logs: [],
        steps: 0,
        error: null,
      });
    },

    stop() {
      if (worker) {
        try {
          worker.postMessage({ id: ++workerRequestSeq, type: "stop" });
        } catch {
          // Ignore post errors if worker already closed.
        }
      }
      killWorker();
      rejectAllPending(emptyRunResult({ line: 1, message: "Execution stopped.", kind: "runtime" }));
    },

    terminate() {
      killWorker();
      rejectAllPending(emptyRunResult({ line: 1, message: "Sandbox session terminated.", kind: "runtime" }));
      frameListeners.clear();
    },

    onFrame(cb) {
      if (typeof cb === "function") {
        frameListeners.add(cb);
      }
      return () => frameListeners.delete(cb);
    },
  };
}
