/**
 * langbuildX — Isolated Dynamic Bundle Sandbox Worker (v2)
 * Evaluates untrusted language bundles (lang/compiler.js + lang/runtime.js)
 * inside a dedicated Web Worker with ZERO DOM, ZERO window, and ZERO Tauri internals.
 *
 * Protocol:
 *   Incoming:
 *     { id, type: "compile", compilerCode, source, options }
 *     { id, type: "run", compilerCode, runtimeCode, source, options, maxSteps, debug, initialEnv }
 *     { id, type: "tick", dt, input }
 *     { id, type: "action", actionId }
 *     { id, type: "stop" }
 *   Outgoing:
 *     { id, type: "compiled", ok, code, tokens, ast, lineMap, error }
 *     { id, type: "result", ok, output, logs, canvasCommands, audioCommands, views, hasTick, hasAction, steps, durationMs, trace, finalEnv, error }
 *     { id, type: "tick-result", ok, canvasCommands, audioCommands, views, output, logs, steps, error }
 *     { id, type: "action-result", ok, canvasCommands, audioCommands, views, output, logs, steps, error }
 *     { id, type: "stopped", ok: true }
 */

const MAX_STEPS = 10000;
const MAX_TRACE = 2000;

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

/**
 * Extract identifier names from a simple or destructured binding pattern
 * appearing between `export const|let|var ` and `=`.
 */
function extractBindingNames(pattern) {
  const names = [];
  const trimmed = String(pattern || "").trim();
  if (!trimmed) return names;

  if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) {
    names.push(trimmed);
    return names;
  }

  // Handle object / array destructuring patterns: { a, b: c, d = 1 } or [x, y]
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
 * Strips only line-anchored exports:
 *   - export default function foo(...) / export default async function foo(...)
 *   - export default class Foo ... / export default <expr>
 *   - export function foo(...) / export async function foo(...) / export function* foo(...)
 *   - export class Foo ...
 *   - export const|let|var name = ...
 *   - export { a, b as c }; (single-line or multi-line)
 *
 * Collects exported names into `module.exports` via assignments appended at
 * the bottom of the transformed code.
 */
function stripModuleExports(source) {
  const src = String(source ?? "");
  const len = src.length;
  const out = [];
  const bindings = []; // { local, exported }
  let i = 0;
  let atLineStart = true;

  // Stack for template literals containing `${ ... }` expressions
  // Each entry is the brace depth inside that `${ ... }`
  const templateBraceStack = [];

  const recordBinding = (local, exported) => {
    if (local && exported) {
      bindings.push({ local, exported });
    }
  };

  while (i < len) {
    const ch = src[i];
    const next = i + 1 < len ? src[i + 1] : "";

    // 1. Single-line comment: // ...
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

    // 2. Block comment: /* ... */
    if (ch === "/" && next === "*") {
      const start = i;
      i += 2;
      while (i < len && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") atLineStart = true;
        i++;
      }
      if (i < len) i += 2;
      out.push(src.slice(start, i));
      // If block comment stayed on a single line after nothing, remain atLineStart only if previous was start
      continue;
    }

    // 3. Single- or double-quoted string literal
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

    // 4. Template literal: `...` (with basic ${...} nesting support)
    if (ch === "`") {
      const start = i;
      i++;
      let hitExpr = false;
      while (i < len) {
        if (src[i] === "\\") {
          i += 2;
          continue;
        }
        if (src[i] === "$" && src[i + 1] === "{") {
          i += 2;
          templateBraceStack.push(0);
          hitExpr = true;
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
      if (hitExpr) continue;
      continue;
    }

    // 5. Track braces inside template literal `${ ... }`
    if (templateBraceStack.length > 0) {
      if (ch === "{") {
        templateBraceStack[templateBraceStack.length - 1]++;
      } else if (ch === "}") {
        const depth = templateBraceStack[templateBraceStack.length - 1];
        if (depth === 0) {
          templateBraceStack.pop();
          // Resume reading the rest of the template literal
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

    // 6. Track newlines / leading whitespace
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

    // 7. Line-anchored ES module export check
    if (
      atLineStart &&
      src.startsWith("export", i) &&
      (i + 6 >= len || !/[\w$]/.test(src[i + 6]))
    ) {
      const afterExport = src.slice(i + 6);

      // 7a. export { a, b as c } (supports multi-line blocks!)
      const braceMatch = afterExport.match(/^[ \t]*\{([\s\S]*?)\}[ \t]*;?/);
      if (braceMatch) {
        const fullMatch = braceMatch[0];
        const inner = braceMatch[1];
        // Strip comments inside the export list before parsing specifiers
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
        // Preserve exact line count so error line numbers remain aligned
        const newlineCount = (fullMatch.match(/\n/g) || []).length;
        out.push(newlineCount > 0 ? "\n".repeat(newlineCount) : "");
        i += 6 + fullMatch.length;
        atLineStart = false;
        continue;
      }

      // 7b. export default async function name(...) / export default function name(...) / export default class Name
      const defNamedMatch = afterExport.match(
        /^[ \t]+default[ \t]+((?:async[ \t]+)?function\*?[ \t]+([A-Za-z_$][\w$]*)|class[ \t]+([A-Za-z_$][\w$]*))/
      );
      if (defNamedMatch) {
        const name = defNamedMatch[2] || defNamedMatch[3];
        recordBinding(name, "default");
        // Strip only "export default "
        const prefixMatch = afterExport.match(/^[ \t]+default[ \t]+/);
        i += 6 + prefixMatch[0].length;
        atLineStart = false;
        continue;
      }

      // 7c. export default <expr> (including anonymous function/class)
      const defExprMatch = afterExport.match(/^[ \t]+default[ \t]+/);
      if (defExprMatch) {
        out.push("const __default_export__ = ");
        recordBinding("__default_export__", "default");
        i += 6 + defExprMatch[0].length;
        atLineStart = false;
        continue;
      }

      // 7d. export async function foo / export function* foo / export function foo / export class Foo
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

      // 7e. export const|let|var <binding> = ...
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

/**
 * Evaluate a module source string inside a shadowed strict-mode Function.
 * NOTE: Do NOT put `eval` in a strict-mode Function parameter list.
 */
function evaluateModule(sourceCode, label = "module") {
  const { code } = stripModuleExports(sourceCode);
  const wrapped = `"use strict";
const module = { exports: {} };
const exports = module.exports;
${code}
return module.exports;`;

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

/**
 * Create the 4 generic domain-agnostic host primitives exposed to createRuntime(host).
 */
function createHostSession(maxSteps = MAX_STEPS, options = {}) {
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
    // 1. Text / log output
    print(...args) {
      output.push(args.map(formatValue).join(" "));
    },
    log(level, msg) {
      logs.push({
        level: String(level || "info"),
        msg: formatValue(msg),
      });
    },

    // 2. Canvas primitives + 60fps tick hook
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

    // 3. Audio primitives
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

    // 4. Declarative view + action hook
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

    // Execution safety & trace helpers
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

function executeCompiledCode(compiledCode, runtime, session) {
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
    session.host,
    runtime,
    runtime,
    session.host.print,
    session.__step,
    session.__trace,
    session.__env,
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

function compileInWorker(compilerCode, source, options = {}) {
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

let activeSession = null;

function runInWorker({ compilerCode, runtimeCode, source, options, maxSteps, debug, initialEnv }) {
  if (activeSession) {
    activeSession.stop();
    activeSession = null;
  }

  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  const compiled = compileInWorker(compilerCode, source, options);

  if (!compiled.ok) {
    const end = typeof performance !== "undefined" ? performance.now() : Date.now();
    return {
      ok: false,
      output: [],
      logs: [],
      canvasCommands: [],
      audioCommands: [],
      views: [],
      hasTick: false,
      hasAction: false,
      steps: 0,
      durationMs: Math.max(0, Math.round((end - start) * 10) / 10),
      trace: [],
      finalEnv: {},
      error: compiled.error,
    };
  }

  const session = createHostSession(maxSteps, { debug, initialEnv });
  let error = null;

  try {
    let runtime = null;
    if (typeof runtimeCode === "string" && runtimeCode.trim()) {
      const runtimeExports = evaluateModule(runtimeCode, "lang/runtime.js");
      const createRuntimeFn = resolveCreateRuntimeFn(runtimeExports);
      if (createRuntimeFn) {
        runtime = createRuntimeFn(session.host);
      }
    }
    executeCompiledCode(compiled.code, runtime, session);
  } catch (err) {
    error = {
      line: err && Number.isFinite(err.line) ? err.line : 1,
      message: err && err.message ? err.message : String(err),
      kind: err && err.kind === "step_limit" ? "step_limit" : "runtime",
    };
  }

  const end = typeof performance !== "undefined" ? performance.now() : Date.now();
  const durationMs = Math.max(0, Math.round((end - start) * 10) / 10);

  const hasTick = error === null && session.hasTick();
  const hasAction = error === null && session.hasAction();
  if (hasTick || hasAction) {
    activeSession = session;
  }

  return {
    ok: error === null,
    output: session.getOutput(),
    logs: session.getLogs(),
    canvasCommands: session.getCanvasCommands(),
    audioCommands: session.getAudioCommands(),
    views: session.getViews(),
    hasTick,
    hasAction,
    steps: session.getSteps(),
    durationMs,
    trace: session.getTrace(),
    finalEnv: session.getFinalEnv(),
    error,
  };
}

self.onmessage = ({ data }) => {
  if (!data || typeof data !== "object") return;
  const id = data.id ?? null;
  const type = data.type || "run";

  if (type === "compile") {
    const res = compileInWorker(
      typeof data.compilerCode === "string" ? data.compilerCode : "",
      typeof data.source === "string" ? data.source : "",
      data.options
    );
    self.postMessage({ id, type: "compiled", ...res });
    return;
  }

  if (type === "run") {
    const res = runInWorker({
      compilerCode: typeof data.compilerCode === "string" ? data.compilerCode : "",
      runtimeCode: typeof data.runtimeCode === "string" ? data.runtimeCode : "",
      source: typeof data.source === "string" ? data.source : "",
      options: data.options,
      maxSteps: data.maxSteps,
      debug: Boolean(data.debug),
      initialEnv: data.initialEnv && typeof data.initialEnv === "object" ? data.initialEnv : null,
    });
    self.postMessage({ id, type: "result", ...res });
    return;
  }

  if (type === "tick") {
    if (!activeSession) {
      self.postMessage({
        id,
        type: "tick-result",
        ok: true,
        canvasCommands: [],
        audioCommands: [],
        views: [],
        output: [],
        logs: [],
        steps: 0,
        error: null,
      });
      return;
    }
    const res = activeSession.runTick(data.dt, data.input);
    self.postMessage({ id, type: "tick-result", ...res });
    return;
  }

  if (type === "action") {
    if (!activeSession) {
      self.postMessage({
        id,
        type: "action-result",
        ok: true,
        canvasCommands: [],
        audioCommands: [],
        views: [],
        output: [],
        logs: [],
        steps: 0,
        error: null,
      });
      return;
    }
    const res = activeSession.runAction(data.actionId);
    self.postMessage({ id, type: "action-result", ...res });
    return;
  }

  if (type === "stop") {
    if (activeSession) {
      activeSession.stop();
      activeSession = null;
    }
    if (id !== null) {
      self.postMessage({ id, type: "stopped", ok: true });
    }
  }
};
