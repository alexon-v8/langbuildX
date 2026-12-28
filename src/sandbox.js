/**
 * langbuildX — Sandboxed Execution Runner (v2)
 * Runs compiled JS in a scoped strict-mode Function exposing only:
 *   __print, __step, __canvas, __story, __data, __audio, __rules, Math
 * Explicitly shadows browser globals (window, document, globalThis, self,
 * fetch, XMLHttpRequest, localStorage, sessionStorage, indexedDB, navigator,
 * location, Function). Note: `eval` is intentionally NOT in the strict-mode
 * parameter list because strict mode forbids naming a parameter `eval`.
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

export function createEmptyArtifacts() {
  return {
    canvas: [],
    story: { startScene: null, scenes: [], initialFlags: {} },
    data: { tables: [], views: [] },
    audio: { tempo: 120, loop: false, events: [] },
    rules: { states: {}, triggers: [], log: [] },
  };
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

function coerceCell(value) {
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value === null || value === undefined) return "";
  const s = String(value).trim();
  if (s === "") return "";
  if (s.toLowerCase() === "true") return true;
  if (s.toLowerCase() === "false") return false;
  const n = Number(s);
  if (Number.isFinite(n) && /^-?\d+(\.\d+)?$/.test(s)) return n;
  return s;
}

function normalizeBeats(beats, fallback = 1) {
  const n = Number(beats);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(32, Math.round(n * 1000) / 1000);
}

function parseFilterCondition(fieldOrCondition, op, value) {
  if (op !== undefined && value !== undefined) {
    return {
      field: String(fieldOrCondition ?? "").trim(),
      op: String(op).trim().toLowerCase(),
      value,
    };
  }
  const raw = String(fieldOrCondition ?? "").trim();
  const m = raw.match(/^([a-zA-Z0-9_.\-\u0080-\uFFFF]+)\s*(===|!==|==|!=|>=|<=|>|<|=|contains)\s*(.+)$/i);
  if (!m) return null;
  let rhs = m[3].trim();
  if ((rhs.startsWith('"') && rhs.endsWith('"')) || (rhs.startsWith("'") && rhs.endsWith("'"))) {
    rhs = rhs.slice(1, -1);
  } else {
    rhs = coerceCell(rhs);
  }
  return {
    field: m[1].trim(),
    op: m[2].trim().toLowerCase(),
    value: rhs,
  };
}

function matchesFilter(row, cond) {
  const leftRaw = row && Object.prototype.hasOwnProperty.call(row, cond.field) ? row[cond.field] : undefined;
  const rightRaw = cond.value;

  const leftNum = Number(leftRaw);
  const rightNum = Number(rightRaw);
  const bothNumeric =
    leftRaw !== "" &&
    rightRaw !== "" &&
    leftRaw !== null &&
    rightRaw !== null &&
    Number.isFinite(leftNum) &&
    Number.isFinite(rightNum);

  const leftStr = String(leftRaw ?? "").toLowerCase();
  const rightStr = String(rightRaw ?? "").toLowerCase();

  switch (cond.op) {
    case ">":
      return bothNumeric ? leftNum > rightNum : leftStr > rightStr;
    case ">=":
      return bothNumeric ? leftNum >= rightNum : leftStr >= rightStr;
    case "<":
      return bothNumeric ? leftNum < rightNum : leftStr < rightStr;
    case "<=":
      return bothNumeric ? leftNum <= rightNum : leftStr <= rightStr;
    case "=":
    case "==":
    case "===":
      return bothNumeric ? leftNum === rightNum : leftStr === rightStr;
    case "!=":
    case "!==":
      return bothNumeric ? leftNum !== rightNum : leftStr !== rightStr;
    case "contains":
      return leftStr.includes(rightStr);
    default:
      return true;
  }
}

function parseCsvLine(line) {
  const result = [];
  let cur = "";
  let inQuote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === "\\" && i + 1 < line.length) {
        cur += line[++i];
      } else if (ch === inQuote) {
        inQuote = null;
      } else {
        cur += ch;
      }
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === ",") {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function createRuntimeContext(maxSteps, options = {}) {
  const limit = Number.isFinite(maxSteps) ? maxSteps : MAX_STEPS;
  const debug = Boolean(options && options.debug);
  const initialEnv = options && options.initialEnv && typeof options.initialEnv === "object"
    ? options.initialEnv
    : null;
  const output = [];
  const commands = [];
  const trace = [];
  const __env = Object.create(null);
  if (initialEnv) {
    Object.assign(__env, initialEnv);
  }
  const story = { startScene: null, scenes: [], initialFlags: {} };
  const data = { tables: [], views: [] };
  const audio = { tempo: 120, loop: false, events: [] };
  const rules = { states: {}, triggers: [], log: [] };

  const artifacts = {
    canvas: commands,
    story,
    data,
    audio,
    rules,
  };

  let steps = 0;
  let currentScene = null;

  const __print = (...args) => {
    output.push(args.map(formatValue).join(" "));
  };

  const __step = (line) => {
    steps += 1;
    if (steps > limit) {
      throw new StepLimitError(line || 1, limit);
    }
  };

  const __trace = (line) => {
    if (!debug || trace.length >= MAX_TRACE) return;
    trace.push({
      step: steps,
      line: Number(line) || 1,
      envSnapshot: cloneEnvSnapshot(__env),
      outputLen: output.length,
      canvasLen: commands.length,
    });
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
    text(x, y, text, color = "#e5e7eb", size = 14) {
      const sz = Number(size);
      commands.push({
        type: "text",
        x: Number(x),
        y: Number(y),
        text: formatValue(text),
        color: String(color || "#e5e7eb"),
        size: Number.isFinite(sz) && sz > 0 ? sz : 14,
      });
    },
  };

  const ensureScene = (id, title) => {
    const cleanId = String(id ?? "start").trim() || "start";
    let scene = story.scenes.find((s) => s.id === cleanId);
    if (!scene) {
      scene = {
        id: cleanId,
        title: title !== undefined && title !== null && String(title).trim() ? String(title).trim() : cleanId,
        lines: [],
        choices: [],
      };
      story.scenes.push(scene);
    } else if (title !== undefined && title !== null && String(title).trim()) {
      scene.title = String(title).trim();
    }
    if (story.startScene === null) {
      story.startScene = scene.id;
    }
    return scene;
  };

  const __story = {
    scene(id, title) {
      currentScene = ensureScene(id, title);
      return currentScene.id;
    },
    say(text) {
      if (!currentScene) {
        currentScene = ensureScene("start", "Start");
      }
      currentScene.lines.push(formatValue(text));
    },
    choice(label, target, ifFlag, setFlag) {
      if (!currentScene) {
        currentScene = ensureScene("start", "Start");
      }
      const entry = {
        label: formatValue(label),
        target: String(target ?? "").trim(),
      };
      if (ifFlag !== undefined && ifFlag !== null && String(ifFlag).trim()) {
        entry.ifFlag = String(ifFlag).trim();
      }
      if (setFlag !== undefined && setFlag !== null && String(setFlag).trim()) {
        entry.setFlag = String(setFlag).trim();
      }
      currentScene.choices.push(entry);
    },
    ifChoice(flag, label, target, setFlag) {
      this.choice(label, target, flag, setFlag);
    },
    flag(name, value = true) {
      const key = String(name ?? "").trim();
      if (!key) return;
      story.initialFlags[key] = Boolean(value);
    },
    goto(target) {
      const t = String(target ?? "").trim();
      if (!t) return;
      if (!currentScene) {
        story.startScene = t;
      } else {
        currentScene.choices.push({ label: "Continue →", target: t });
      }
    },
  };

  const findTable = (name) => {
    if (name && String(name).trim()) {
      const key = String(name).trim();
      const found = data.tables.find((t) => t.name === key);
      if (found) return found;
    }
    return data.tables.length > 0 ? data.tables[data.tables.length - 1] : null;
  };

  const ensureTable = (name, columns = []) => {
    const key = String(name ?? "data").trim() || "data";
    let table = data.tables.find((t) => t.name === key);
    if (!table) {
      table = { name: key, columns: Array.isArray(columns) ? columns.map(String) : [], rows: [] };
      data.tables.push(table);
    } else if (table.columns.length === 0 && Array.isArray(columns) && columns.length > 0) {
      table.columns = columns.map(String);
    }
    return table;
  };

  const __data = {
    load(name, sourceOrRows, columns) {
      const key = String(name ?? "data").trim() || "data";
      let cols = Array.isArray(columns)
        ? columns.map((c) => String(c).trim()).filter(Boolean)
        : typeof columns === "string" && columns.trim()
          ? parseCsvLine(columns).filter(Boolean)
          : [];
      let rows = [];

      if (typeof sourceOrRows === "string" && sourceOrRows.trim()) {
        const lines = sourceOrRows
          .replace(/\r\n/g, "\n")
          .split(/\n|;/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length > 0) {
          if (cols.length === 0) {
            cols = parseCsvLine(lines[0]);
            for (let i = 1; i < lines.length; i++) {
              const parts = parseCsvLine(lines[i]);
              const row = {};
              cols.forEach((c, idx) => {
                row[c] = coerceCell(parts[idx]);
              });
              rows.push(row);
            }
          } else {
            for (const line of lines) {
              const parts = parseCsvLine(line);
              const row = {};
              cols.forEach((c, idx) => {
                row[c] = coerceCell(parts[idx]);
              });
              rows.push(row);
            }
          }
        }
      } else if (Array.isArray(sourceOrRows)) {
        if (sourceOrRows.length > 0 && typeof sourceOrRows[0] === "object" && !Array.isArray(sourceOrRows[0])) {
          const colSet = new Set(cols);
          for (const item of sourceOrRows) {
            if (item && typeof item === "object") {
              Object.keys(item).forEach((k) => colSet.add(k));
            }
          }
          cols = [...colSet];
          rows = sourceOrRows.map((item) => {
            const row = {};
            for (const c of cols) {
              row[c] = coerceCell(item ? item[c] : undefined);
            }
            return row;
          });
        } else if (sourceOrRows.length > 0 && Array.isArray(sourceOrRows[0])) {
          if (cols.length === 0) {
            cols = sourceOrRows[0].map((v) => String(v).trim());
            for (let i = 1; i < sourceOrRows.length; i++) {
              const row = {};
              cols.forEach((c, idx) => {
                row[c] = coerceCell(sourceOrRows[i][idx]);
              });
              rows.push(row);
            }
          } else {
            for (const arr of sourceOrRows) {
              const row = {};
              cols.forEach((c, idx) => {
                row[c] = coerceCell(arr[idx]);
              });
              rows.push(row);
            }
          }
        }
      }

      const existingIdx = data.tables.findIndex((t) => t.name === key);
      const table = { name: key, columns: cols, rows };
      if (existingIdx >= 0) {
        data.tables[existingIdx] = table;
      } else {
        data.tables.push(table);
      }
      return table.name;
    },
    addRow(tableName, rowData) {
      const table = ensureTable(tableName);
      let row = {};
      if (rowData && typeof rowData === "object" && !Array.isArray(rowData)) {
        for (const [k, v] of Object.entries(rowData)) {
          if (!table.columns.includes(k)) table.columns.push(k);
          row[k] = coerceCell(v);
        }
      } else if (Array.isArray(rowData)) {
        if (table.columns.length === 0) {
          table.columns = rowData.map((_, i) => `col${i + 1}`);
        }
        table.columns.forEach((c, i) => {
          row[c] = coerceCell(rowData[i]);
        });
      } else if (typeof rowData === "string") {
        const parts = parseCsvLine(rowData);
        if (table.columns.length === 0) {
          table.columns = parts.map((_, i) => `col${i + 1}`);
        }
        table.columns.forEach((c, i) => {
          row[c] = coerceCell(parts[i]);
        });
      }
      table.rows.push(row);
      return table.name;
    },
    filter(tableName, fieldOrCondition, op, value) {
      const table = findTable(tableName);
      if (!table) return tableName;
      const cond = parseFilterCondition(fieldOrCondition, op, value);
      if (!cond) return table.name;
      table.rows = table.rows.filter((r) => matchesFilter(r, cond));
      return table.name;
    },
    sort(tableName, field, direction = "asc") {
      const table = findTable(tableName);
      if (!table) return tableName;
      const key = String(field ?? "").trim();
      const desc = /^(desc|descending|down|high|reverse)$/i.test(String(direction ?? "asc").trim());
      table.rows = [...table.rows].sort((a, b) => {
        const av = a ? a[key] : undefined;
        const bv = b ? b[key] : undefined;
        const an = Number(av);
        const bn = Number(bv);
        let cmp = 0;
        if (av !== "" && bv !== "" && av !== null && bv !== null && Number.isFinite(an) && Number.isFinite(bn)) {
          cmp = an - bn;
        } else {
          cmp = String(av ?? "").localeCompare(String(bv ?? ""));
        }
        return desc ? -cmp : cmp;
      });
      return table.name;
    },
    aggregate(tableName, op, field, title) {
      const table = findTable(tableName);
      if (!table) return 0;
      const rawOp = String(op ?? "count").trim().toLowerCase();
      const normOp = rawOp === "mean" || rawOp === "average" ? "avg" : rawOp === "total" ? "sum" : rawOp;
      const key = String(field ?? "").trim();
      let result = 0;
      if (normOp === "count") {
        result = table.rows.length;
      } else {
        const nums = table.rows
          .map((r) => (r ? Number(r[key]) : NaN))
          .filter((n) => Number.isFinite(n));
        if (nums.length === 0) {
          result = 0;
        } else if (normOp === "sum") {
          result = nums.reduce((a, b) => a + b, 0);
        } else if (normOp === "avg") {
          result = nums.reduce((a, b) => a + b, 0) / nums.length;
        } else if (normOp === "min") {
          result = Math.min(...nums);
        } else if (normOp === "max") {
          result = Math.max(...nums);
        }
        result = Math.round(result * 10000) / 10000;
      }
      data.views.push({
        type: "aggregate",
        title: title ? String(title) : `${normOp}(${key || "*"})`,
        tableName: table.name,
        ...(key ? { yKey: key } : {}),
        aggOp: normOp,
        value: result,
      });
      return result;
    },
    table(tableName, title) {
      const table = findTable(tableName);
      if (!table) return null;
      data.views.push({
        type: "table",
        title: title ? String(title) : table.name,
        tableName: table.name,
      });
      return table.name;
    },
    barChart(tableName, xKey, yKey, title) {
      const table = findTable(tableName);
      if (!table) return null;
      let resolvedX = xKey ? String(xKey).trim() : table.columns[0] || "";
      let resolvedY = yKey ? String(yKey).trim() : "";
      if (!resolvedY) {
        const numCol = table.columns.find(
          (c) => c !== resolvedX && table.rows.some((r) => r && Number.isFinite(Number(r[c])) && r[c] !== "")
        );
        resolvedY = numCol || table.columns[1] || table.columns[0] || "";
      }
      data.views.push({
        type: "bar_chart",
        title: title ? String(title) : `${table.name}: ${resolvedY} by ${resolvedX}`,
        tableName: table.name,
        xKey: resolvedX,
        yKey: resolvedY,
      });
      return table.name;
    },
  };

  const __audio = {
    tempo(bpm) {
      const n = Number(bpm);
      if (Number.isFinite(n)) {
        audio.tempo = Math.max(30, Math.min(300, Math.round(n)));
      }
    },
    loop(flag = true) {
      audio.loop = Boolean(flag);
    },
    note(pitch, beats = 1) {
      audio.events.push({
        type: "note",
        pitch: String(pitch ?? "C4").trim(),
        beats: normalizeBeats(beats, 1),
      });
    },
    chord(pitches, beats = 1) {
      const list = Array.isArray(pitches)
        ? pitches.map((p) => String(p).trim()).filter(Boolean)
        : String(pitches ?? "C4 E4 G4")
            .split(/[\s,]+/)
            .map((p) => p.trim())
            .filter(Boolean);
      audio.events.push({
        type: "chord",
        pitches: list,
        beats: normalizeBeats(beats, 1),
      });
    },
    drum(drum, beats = 0.5) {
      audio.events.push({
        type: "drum",
        drum: String(drum ?? "kick").trim().toLowerCase(),
        beats: normalizeBeats(beats, 0.5),
      });
    },
    rest(beats = 1) {
      audio.events.push({
        type: "rest",
        beats: normalizeBeats(beats, 1),
      });
    },
  };

  const __rules = {
    state(name, value) {
      const key = String(name ?? "").trim();
      if (!key) return;
      rules.states[key] = cloneJsonSafe(value);
    },
    transition(name, value, message) {
      const key = String(name ?? "").trim();
      if (!key) return;
      const prev = Object.prototype.hasOwnProperty.call(rules.states, key) ? rules.states[key] : undefined;
      rules.states[key] = cloneJsonSafe(value);
      rules.log.push(
        message ? formatValue(message) : `${key}: ${formatValue(prev)} → ${formatValue(value)}`
      );
    },
    on(eventName, actionLabel, setState, message) {
      const evt = String(eventName ?? "").trim();
      if (!evt) return;
      const entry = {
        event: evt,
        actionLabel: formatValue(actionLabel || message || "triggered"),
      };
      if (setState && typeof setState === "object" && !Array.isArray(setState)) {
        entry.setState = cloneJsonSafe(setState);
      }
      if (message !== undefined && message !== null && String(message).trim()) {
        entry.message = formatValue(message);
      }
      rules.triggers.push(entry);
    },
    emit(eventName) {
      const evt = String(eventName ?? "").trim();
      if (!evt) return 0;
      const lower = evt.toLowerCase();
      let matched = 0;
      for (const trig of rules.triggers) {
        if (String(trig.event).toLowerCase() === lower) {
          matched += 1;
          if (trig.setState && typeof trig.setState === "object") {
            for (const [k, v] of Object.entries(trig.setState)) {
              rules.states[k] = cloneJsonSafe(v);
            }
          }
          rules.log.push(trig.message ? `[${evt}] ${trig.message}` : `[${evt}] ${trig.actionLabel}`);
        }
      }
      if (matched === 0) {
        rules.log.push(`[${evt}] (no matching trigger)`);
      }
      return matched;
    },
  };

  return {
    output,
    commands,
    artifacts,
    trace,
    getSteps: () => steps,
    getFinalEnv: () => cloneEnvSnapshot(__env),
    __print,
    __step,
    __trace,
    __env,
    __canvas,
    __story,
    __data,
    __audio,
    __rules,
  };
}

/**
 * Execute compiled JavaScript code inside the sandbox.
 * Returns:
 *   {
 *     ok: boolean,
 *     output: string[],
 *     commands: Array<object>,
 *     artifacts: object,
 *     steps: number,
 *     durationMs: number,
 *     trace: Array<{ step: number, line: number, envSnapshot: object, outputLen: number, canvasLen: number }>,
 *     finalEnv: object,
 *     error: null | { line: number, message: string, kind: "step_limit" | "runtime" }
 *   }
 */
export function runInSandbox(compiledCode, options = {}) {
  const maxSteps = Number.isFinite(options.maxSteps) ? options.maxSteps : MAX_STEPS;
  const debug = Boolean(options && options.debug);
  const initialEnv = options && options.initialEnv && typeof options.initialEnv === "object"
    ? options.initialEnv
    : null;
  const ctx = createRuntimeContext(maxSteps, { debug, initialEnv });

  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  let error = null;

  try {
    // Reuse sandbox-provided __env so initialEnv seeding, __trace snapshots,
    // and finalEnv extraction all observe the live variable scope.
    const preparedCode = String(compiledCode ?? "").replace(
      /^\s*const __env = Object\.create\(null\);/,
      "/* __env provided by sandbox */"
    );

    // Track current source line via __line inside generated code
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

    // NOTE: Do NOT include `eval` in a strict-mode Function parameter list.
    // eslint-disable-next-line no-new-func
    const runner = new Function(
      "__print",
      "__step",
      "__trace",
      "__env",
      "__canvas",
      "__story",
      "__data",
      "__audio",
      "__rules",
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
      ctx.__print,
      ctx.__step,
      ctx.__trace,
      ctx.__env,
      ctx.__canvas,
      ctx.__story,
      ctx.__data,
      ctx.__audio,
      ctx.__rules,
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
    output: ctx.output,
    commands: ctx.commands,
    artifacts: ctx.artifacts,
    steps: ctx.getSteps(),
    durationMs,
    trace: ctx.trace,
    finalEnv: ctx.getFinalEnv(),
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
  const debug = Boolean(options && options.debug);
  const initialEnv = options && options.initialEnv && typeof options.initialEnv === "object"
    ? options.initialEnv
    : null;

  if (typeof Worker === "undefined") {
    return Promise.resolve(runInSandbox(compiledCode, { maxSteps, debug, initialEnv }));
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
      // Fallback to synchronous sandbox if module Worker cannot be created in this environment.
      finish(runInSandbox(compiledCode, { maxSteps, debug, initialEnv }));
      return;
    }

    timerId = setTimeout(() => {
      finish({
        ok: false,
        output: [],
        commands: [],
        artifacts: createEmptyArtifacts(),
        steps: 0,
        durationMs: timeoutMs,
        trace: [],
        finalEnv: {},
        error: {
          line: 1,
          message: `Execution timed out after ${timeoutMs}ms and the sandbox worker was terminated.`,
          kind: "step_limit",
        },
      });
    }, timeoutMs);

    worker.onmessage = ({ data }) => {
      if (!data || data.id !== id) return;
      const commands = Array.isArray(data.commands) ? data.commands : [];
      const fallbackArtifacts = createEmptyArtifacts();
      const rawArtifacts = data.artifacts && typeof data.artifacts === "object" ? data.artifacts : {};
      const artifacts = {
        canvas: Array.isArray(rawArtifacts.canvas) ? rawArtifacts.canvas : commands,
        story: rawArtifacts.story && typeof rawArtifacts.story === "object" ? rawArtifacts.story : fallbackArtifacts.story,
        data: rawArtifacts.data && typeof rawArtifacts.data === "object" ? rawArtifacts.data : fallbackArtifacts.data,
        audio: rawArtifacts.audio && typeof rawArtifacts.audio === "object" ? rawArtifacts.audio : fallbackArtifacts.audio,
        rules: rawArtifacts.rules && typeof rawArtifacts.rules === "object" ? rawArtifacts.rules : fallbackArtifacts.rules,
      };
      finish({
        ok: Boolean(data.ok),
        output: Array.isArray(data.output) ? data.output : [],
        commands: artifacts.canvas,
        artifacts,
        steps: Number.isFinite(data.steps) ? data.steps : 0,
        durationMs: Number.isFinite(data.durationMs) ? data.durationMs : 0,
        trace: Array.isArray(data.trace) ? data.trace : [],
        finalEnv: data.finalEnv && typeof data.finalEnv === "object" ? data.finalEnv : {},
        error: data.error ?? null,
      });
    };

    worker.onerror = (event) => {
      finish({
        ok: false,
        output: [],
        commands: [],
        artifacts: createEmptyArtifacts(),
        steps: 0,
        durationMs: 0,
        trace: [],
        finalEnv: {},
        error: {
          line: 1,
          message: event?.message || "Sandbox worker encountered an unexpected error.",
          kind: "runtime",
        },
      });
    };

    worker.postMessage({
      id,
      compiledCode: String(compiledCode ?? ""),
      maxSteps,
      debug,
      initialEnv,
    });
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
      case "text":
        ctx.fillStyle = cmd.color || "#e5e7eb";
        ctx.font = `${Number(cmd.size) || 14}px system-ui, -apple-system, sans-serif`;
        ctx.fillText(String(cmd.text ?? ""), cmd.x, cmd.y);
        break;
    }
  }
}
