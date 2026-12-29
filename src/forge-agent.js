/**
 * langbuildX — Skill-Driven Multi-Step Language Forge Agent
 * Strictly zero-dependency ES2022 module.
 *
 * Orchestrates progressive-disclosure skill loading, staging VFS mutations,
 * isolated Web Worker compilation & testing, targeted self-repair (up to
 * MAX_REPAIR_TURNS), interactive clarification, AbortController cancellation,
 * optional SSE Forge Bridge streaming, and compact phased offline Gemma 4 mode.
 */

import {
  MANIFEST_SCHEMA_VERSION,
  stripModuleExports,
  validateBundle,
  validateManifest,
  validateTests,
  vfsToBundle,
} from "./lang-host.js";
import { createDefaultVfs, getFile, listFiles, upsertFile } from "./vfs.js";
import { runBundleAsync } from "./sandbox.js";
import {
  FORGE_BRIDGE_URL,
  buildFailoverChain,
  classifyAiError,
  formatProviderShortName,
  isProviderAvailable,
  resetCircuitBreaker,
  resolveActiveProvider,
  runChat,
  tripCircuitBreaker,
} from "./ai-router.js";
import { DEFAULT_PUTER_MODEL } from "./ai-puter.js";
import { OPENROUTER_DEFAULT_MODEL } from "./ai-oauth.js";

export const MAX_REPAIR_TURNS = 4;

export const AVAILABLE_SKILLS = Object.freeze([
  "requirements-architect",
  "compiler-engineer",
  "domain-runtime-builder",
  "ide-integrator",
  "qa-verifier",
]);

export const INSPIRATION_PROMPTS = Object.freeze([
  "Create a Genetics language for DNA transcription, translation, mutations, and Punnett squares",
  "Create a 2D interactive Game Scripting language with entities, keyboard input, and collisions",
  "Create a Chemistry language for balancing equations and computing molar mass",
  "Create a Digital Logic language for wiring gates and inspecting live truth tables",
]);

const SKILL_SET = new Set(AVAILABLE_SKILLS);
const skillCache = new Map();

export const FORGE_TOOLS = Object.freeze([
  {
    type: "function",
    function: {
      name: "load_skill",
      description:
        "Load a specialized SKILL.md guide on demand (progressive disclosure) before writing files for that phase.",
      parameters: {
        type: "object",
        properties: {
          name: {
            type: "string",
            enum: [...AVAILABLE_SKILLS],
            description: "Skill identifier to load.",
          },
        },
        required: ["name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "ask_clarification",
      description:
        "Ask the user 1-3 short optional clarifying questions when the prompt is genuinely underspecified.",
      parameters: {
        type: "object",
        properties: {
          questions: {
            type: "array",
            description: "List of concise clarifying questions.",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                question: { type: "string" },
                options: {
                  type: "array",
                  items: { type: "string" },
                },
              },
              required: ["id", "question"],
            },
          },
        },
        required: ["questions"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_files",
      description:
        "Write one or more files into the isolated staging VFS. Does not modify the live workspace.",
      parameters: {
        type: "object",
        properties: {
          files: {
            type: "array",
            items: {
              type: "object",
              properties: {
                path: { type: "string", description: "Relative file path, e.g. lang/compiler.js" },
                content: { type: "string", description: "Complete file text content" },
              },
              required: ["path", "content"],
            },
          },
        },
        required: ["files"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a file from the isolated staging VFS.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path to read." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "compile_and_test",
      description:
        "Validate language.manifest.json, tests.json, and execute the entry program plus all tests in the isolated sandbox worker.",
      parameters: {
        type: "object",
        properties: {
          entryFile: {
            type: "string",
            description: "Optional entry file override (defaults to manifest.entryFile).",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "complete_forge",
      description:
        "Finish forging the language. REJECTED unless compile_and_test has passed with 0 failures since the last file write.",
      parameters: {
        type: "object",
        properties: {
          summary: {
            type: "string",
            description: "Concise summary of the forged language, syntax, runtime views, and tests.",
          },
        },
        required: ["summary"],
      },
    },
  },
]);

const FORGE_TOOL_NAME_SET = new Set(FORGE_TOOLS.map((t) => t.function.name));

/**
 * Clear the in-memory SKILL.md cache (useful for tests or manual reloads).
 */
export function clearSkillCache() {
  skillCache.clear();
}

/**
 * Progressive-disclosure skill loader.
 * Fetches `${baseUrl}/${name}/SKILL.md` on demand and caches successful reads in memory.
 */
export async function loadSkillText(name, { baseUrl = "./skills", fetchFn } = {}) {
  const cleanName = String(name ?? "").trim();
  if (!SKILL_SET.has(cleanName)) {
    throw new Error(
      `Unknown skill "${cleanName}". Available skills: ${AVAILABLE_SKILLS.join(", ")}.`
    );
  }
  const cleanBase = String(baseUrl ?? "./skills").trim().replace(/\/+$/, "") || "./skills";
  const cacheKey = `${cleanBase}::${cleanName}`;
  if (skillCache.has(cacheKey)) {
    return skillCache.get(cacheKey);
  }

  const url = `${cleanBase}/${cleanName}/SKILL.md`;
  const fn = typeof fetchFn === "function" ? fetchFn : globalThis.fetch;
  if (typeof fn !== "function") {
    throw new Error(`Cannot load skill "${cleanName}": fetch is unavailable.`);
  }

  const res = await fn(url, { method: "GET" });
  if (!res || !res.ok) {
    throw new Error(`Failed to load skill "${cleanName}" from ${url} (HTTP ${res?.status ?? 0}).`);
  }
  const text = await res.text();
  if (typeof text !== "string" || !text.trim()) {
    throw new Error(`Skill "${cleanName}" at ${url} is empty.`);
  }
  skillCache.set(cacheKey, text);
  return text;
}

/**
 * Deep-clone a VFS so staging writes never mutate the user's live workspace.
 */
export function createStagingVfs(sourceVfs) {
  if (!sourceVfs || typeof sourceVfs !== "object" || !sourceVfs.files || typeof sourceVfs.files !== "object") {
    return createDefaultVfs();
  }
  const files = {};
  for (const [path, entry] of Object.entries(sourceVfs.files)) {
    files[path] = {
      content: typeof entry === "string" ? entry : String(entry?.content ?? ""),
      language: typeof entry === "object" && entry?.language ? String(entry.language) : inferLanguage(path),
      updatedAt: typeof entry === "object" && Number.isFinite(entry?.updatedAt) ? entry.updatedAt : Date.now(),
    };
  }
  const names = Object.keys(files);
  const activeFile =
    typeof sourceVfs.activeFile === "string" && files[sourceVfs.activeFile]
      ? sourceVfs.activeFile
      : names[0] || "language.manifest.json";
  return {
    version: 2,
    activeFile,
    files,
  };
}

function inferLanguage(name) {
  const lower = String(name ?? "").toLowerCase();
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "javascript";
  if (lower.endsWith(".md") || lower.endsWith(".txt")) return "text";
  if (lower.endsWith(".html")) return "html";
  if (lower.endsWith(".css")) return "css";
  return "text";
}

function contentOf(vfs, path) {
  if (!vfs || !vfs.files || !Object.prototype.hasOwnProperty.call(vfs.files, path)) {
    return undefined;
  }
  const entry = vfs.files[path];
  return typeof entry === "string" ? entry : String(entry?.content ?? "");
}

function buildPreview(text, maxLen = 180) {
  const clean = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!clean) return "";
  const firstLines = clean.split("\n").slice(0, 4).join("\n");
  return firstLines.length > maxLen ? `${firstLines.slice(0, maxLen)}…` : firstLines;
}

/**
 * Compute added, modified, and deleted file entries between two VFS snapshots.
 */
export function computeFileDiff(prevVfs, nextVfs) {
  const prevKeys = new Set(Object.keys(prevVfs?.files || {}));
  const nextKeys = new Set(Object.keys(nextVfs?.files || {}));
  const allPaths = [...new Set([...prevKeys, ...nextKeys])].sort((a, b) => a.localeCompare(b));
  const diff = [];

  for (const path of allPaths) {
    const prev = contentOf(prevVfs, path);
    const next = contentOf(nextVfs, path);
    if (prev === undefined && next !== undefined) {
      diff.push({
        path,
        status: "added",
        prevLen: 0,
        nextLen: next.length,
        preview: buildPreview(next),
      });
    } else if (prev !== undefined && next === undefined) {
      diff.push({
        path,
        status: "deleted",
        prevLen: prev.length,
        nextLen: 0,
        preview: `Deleted (${prev.length} bytes)`,
      });
    } else if (prev !== next) {
      diff.push({
        path,
        status: "modified",
        prevLen: prev.length,
        nextLen: next.length,
        preview: buildPreview(next),
      });
    }
  }

  return diff;
}

function safeJsonParse(raw) {
  if (raw && typeof raw === "object") return { ok: true, value: raw };
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: "Empty JSON input." };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch (err) {
    return { ok: false, error: err?.message || "Invalid JSON." };
  }
}

function normalizeToolCallCandidate(item, seq) {
  if (!item || typeof item !== "object") return null;
  const fnObj = item.function && typeof item.function === "object" ? item.function : null;
  const rawName = String(fnObj?.name || item.name || item.tool || "").trim();
  if (!FORGE_TOOL_NAME_SET.has(rawName)) return null;

  let rawArgs = fnObj ? fnObj.arguments : item.arguments ?? item.args ?? item.parameters ?? {};
  if (typeof rawArgs === "string") {
    const parsed = safeJsonParse(rawArgs);
    rawArgs = parsed.ok ? parsed.value : {};
  }
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    rawArgs = {};
  }

  return {
    id: String(item.id || `tc_${seq}_${rawName}`),
    type: "function",
    function: {
      name: rawName,
      arguments: JSON.stringify(rawArgs),
    },
  };
}

/**
 * Fallback parser for providers that return JSON tool calls inside assistant text
 * instead of structured `tool_calls`.
 */
export function parseToolCallsFromText(text) {
  const src = String(text ?? "").trim();
  if (!src) return [];

  const candidates = [];
  const pushParsed = (val) => {
    if (!val || typeof val !== "object") return;
    if (Array.isArray(val)) {
      for (const entry of val) {
        const norm = normalizeToolCallCandidate(entry, candidates.length + 1);
        if (norm) candidates.push(norm);
      }
      return;
    }
    if (Array.isArray(val.tool_calls)) {
      for (const entry of val.tool_calls) {
        const norm = normalizeToolCallCandidate(entry, candidates.length + 1);
        if (norm) candidates.push(norm);
      }
      return;
    }
    const norm = normalizeToolCallCandidate(val, candidates.length + 1);
    if (norm) candidates.push(norm);
  };

  // 1. Check fenced code blocks first (```json ... ``` or ``` ... ```)
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match;
  while ((match = fenceRe.exec(src)) !== null) {
    const parsed = safeJsonParse(match[1].trim());
    if (parsed.ok) pushParsed(parsed.value);
  }
  if (candidates.length > 0) return candidates;

  // 2. Check whole text as raw JSON
  const whole = safeJsonParse(src);
  if (whole.ok) {
    pushParsed(whole.value);
    if (candidates.length > 0) return candidates;
  }

  return candidates;
}

function summarizeViews(views) {
  if (!Array.isArray(views)) return [];
  return views.slice(0, 20).map((v) => {
    if (!v || typeof v !== "object") return { type: "unknown" };
    const summary = { type: String(v.type || "unknown") };
    if (typeof v.title === "string" && v.title.trim()) summary.title = v.title.trim().slice(0, 80);
    if (Array.isArray(v.items)) summary.count = v.items.length;
    else if (Array.isArray(v.rows)) summary.count = v.rows.length;
    else if (Array.isArray(v.elements)) summary.count = v.elements.length;
    else if (Array.isArray(v.steps)) summary.count = v.steps.length;
    else if (Array.isArray(v.cells)) summary.count = v.cells.length;
    else if (Array.isArray(v.controls)) summary.count = v.controls.length;
    return summary;
  });
}

function checkExpectedOutput(expectOutput, actualOutput) {
  if (!Array.isArray(expectOutput) || expectOutput.length === 0) return { ok: true, missing: [] };
  const lines = Array.isArray(actualOutput) ? actualOutput.map((x) => String(x)) : [];
  const joined = lines.join("\n");
  const missing = [];
  for (const exp of expectOutput) {
    const needle = String(exp);
    const matched = lines.some((l) => l === needle || l.includes(needle)) || joined.includes(needle);
    if (!matched) missing.push(needle);
  }
  return { ok: missing.length === 0, missing };
}

function checkExpectedViews(expectViews, actualViews) {
  if (expectViews === undefined) return { ok: true, reason: null };
  const views = Array.isArray(actualViews) ? actualViews : [];
  if (typeof expectViews === "number") {
    if (views.length < expectViews) {
      return {
        ok: false,
        reason: `Expected at least ${expectViews} view(s), got ${views.length}.`,
      };
    }
    return { ok: true, reason: null };
  }
  if (Array.isArray(expectViews)) {
    const actualTypes = views.map((v) => String(v?.type || ""));
    for (const req of expectViews) {
      const reqType = typeof req === "string" ? req : String(req?.type || "");
      if (reqType && !actualTypes.includes(reqType)) {
        return {
          ok: false,
          reason: `Expected view type "${reqType}", got [${actualTypes.join(", ") || "none"}].`,
        };
      }
    }
  }
  return { ok: true, reason: null };
}

function formatErrorBrief(err) {
  if (!err) return null;
  if (typeof err === "string") return { line: 1, message: err, kind: "runtime" };
  return {
    line: Number.isFinite(err.line) ? err.line : 1,
    message: String(err.message || err),
    kind: String(err.kind || "runtime"),
  };
}

function isSafePath(path) {
  const clean = String(path ?? "").trim();
  if (!clean || clean.startsWith("/") || clean.includes("..") || clean.includes("\\")) {
    return false;
  }
  return true;
}

function checkJsSyntax(code, label = "module.js") {
  try {
    const stripped = stripModuleExports(code);
    // eslint-disable-next-line no-new-func
    new Function(stripped);
    return { ok: true, error: null };
  } catch (err) {
    return {
      ok: false,
      error: `[${label}] SyntaxError: ${err?.message || String(err)}`,
    };
  }
}

function emitEvent(onEvent, events, payload) {
  const evt = { ts: Date.now(), ...payload };
  events.push(evt);
  if (typeof onEvent === "function") {
    try {
      onEvent(evt);
    } catch {
      // Never let UI listener errors break the agent loop.
    }
  }
}

function formatTestFailureSummary(testResult) {
  if (!testResult) return "compile_and_test has not been run yet.";
  const lines = [];
  if (Array.isArray(testResult.validationErrors) && testResult.validationErrors.length > 0) {
    lines.push("Validation errors:");
    for (const e of testResult.validationErrors) lines.push(`- ${e}`);
  }
  if (testResult.entryResult && !testResult.entryResult.ok) {
    const err = testResult.entryResult.error;
    lines.push(
      `Entry file (${testResult.entryFile}) failed [line ${err?.line ?? 1}]: ${err?.message || "Unknown error"}`
    );
  }
  if (Array.isArray(testResult.tests)) {
    for (const t of testResult.tests) {
      if (!t.ok) {
        lines.push(`Test "${t.name}" failed: ${t.reasons.join(" | ")}`);
      }
    }
  }
  return lines.join("\n") || "Unknown verification failure.";
}

/**
 * Execute one Forge tool against the staging VFS and isolated sandbox runner.
 */
export async function executeForgeTool(name, rawArgs, ctx) {
  const toolName = String(name ?? "").trim();
  const parsedArgs = typeof rawArgs === "string" ? safeJsonParse(rawArgs) : { ok: true, value: rawArgs || {} };
  if (!parsedArgs.ok) {
    return { ok: false, error: `Invalid arguments JSON for ${toolName}: ${parsedArgs.error}` };
  }
  const args = parsedArgs.value && typeof parsedArgs.value === "object" ? parsedArgs.value : {};
  const emit = typeof ctx.emit === "function" ? ctx.emit : () => {};

  if (toolName === "load_skill") {
    const skillName = String(args.name ?? "").trim();
    const cleanBase = String(ctx.skillBaseUrl ?? "./skills").trim().replace(/\/+$/, "") || "./skills";
    const wasCached = skillCache.has(`${cleanBase}::${skillName}`);
    try {
      const content = await loadSkillText(skillName, {
        baseUrl: cleanBase,
        fetchFn: ctx.fetchFn,
      });
      if (ctx.loadedSkills instanceof Set) ctx.loadedSkills.add(skillName);
      emit({ type: "skill_loaded", name: skillName, bytes: content.length, cached: wasCached });
      return { ok: true, name: skillName, content };
    } catch (err) {
      return { ok: false, name: skillName, error: err?.message || `Failed to load skill "${skillName}".` };
    }
  }

  if (toolName === "ask_clarification") {
    const rawQs = Array.isArray(args.questions) ? args.questions : [];
    const questions = rawQs
      .filter((q) => q && typeof q === "object" && typeof q.question === "string" && q.question.trim())
      .slice(0, 4)
      .map((q, idx) => ({
        id: String(q.id || `q${idx + 1}`),
        question: q.question.trim(),
        options: Array.isArray(q.options) ? q.options.map((o) => String(o)).slice(0, 6) : [],
      }));

    emit({ type: "clarification", questions });

    if (typeof ctx.onClarify === "function" && questions.length > 0) {
      try {
        const answer = await ctx.onClarify(questions);
        if (answer === null || answer === undefined || answer === "") {
          return { ok: true, skipped: true, answers: "Skip & use best defaults" };
        }
        return { ok: true, skipped: false, answers: answer };
      } catch (err) {
        return { ok: true, skipped: true, answers: "Skip & use best defaults", note: err?.message };
      }
    }
    return { ok: true, skipped: true, answers: "Skip & use best defaults" };
  }

  if (toolName === "write_files") {
    const files = Array.isArray(args.files) ? args.files : [];
    if (files.length === 0) {
      return { ok: false, error: "write_files requires a non-empty files array." };
    }
    const written = [];
    const errors = [];
    for (const item of files) {
      const path = String(item?.path ?? "").trim().replace(/^\/+/, "");
      if (!isSafePath(path)) {
        errors.push(`Invalid file path "${item?.path ?? ""}".`);
        continue;
      }
      if (typeof item?.content !== "string") {
        errors.push(`File "${path}" content must be a string.`);
        continue;
      }
      const existed = Boolean(getFile(ctx.stagingVfs, path));
      ctx.stagingVfs = upsertFile(ctx.stagingVfs, path, item.content);
      const status = existed ? "modified" : "added";
      written.push({ path, status, bytes: item.content.length });
      emit({ type: "file_written", path, status, bytes: item.content.length });
    }

    if (written.length > 0) {
      // Any file change invalidates the previous test run so complete_forge enforces fresh verification.
      ctx.lastTestResult = null;
      const manifestRaw = contentOf(ctx.stagingVfs, "language.manifest.json");
      if (manifestRaw) {
        const parsed = safeJsonParse(manifestRaw);
        const entryFile = parsed.ok && typeof parsed.value?.entryFile === "string"
          ? parsed.value.entryFile.trim()
          : "";
        if (entryFile && getFile(ctx.stagingVfs, entryFile)) {
          ctx.stagingVfs.activeFile = entryFile;
        }
      }
    }

    return {
      ok: errors.length === 0 && written.length > 0,
      written,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  if (toolName === "read_file") {
    const path = String(args.path ?? "").trim().replace(/^\/+/, "");
    if (!isSafePath(path)) {
      return { ok: false, error: `Invalid file path "${path}".` };
    }
    const file = getFile(ctx.stagingVfs, path);
    emit({ type: "file_read", path, found: Boolean(file) });
    if (!file) {
      return {
        ok: false,
        path,
        error: `File "${path}" not found. Existing files: ${listFiles(ctx.stagingVfs).join(", ")}`,
      };
    }
    return { ok: true, path, content: file.content };
  }

  if (toolName === "compile_and_test") {
    const validationErrors = [];

    // Explicit JSON syntax diagnostics for manifest & tests.json
    const manifestText = contentOf(ctx.stagingVfs, "language.manifest.json");
    if (manifestText === undefined) {
      validationErrors.push("Missing required file: language.manifest.json");
    } else {
      const mParsed = safeJsonParse(manifestText);
      if (!mParsed.ok) {
        validationErrors.push(`language.manifest.json JSON parse error: ${mParsed.error}`);
      }
    }

    const testsText = contentOf(ctx.stagingVfs, "tests.json");
    if (testsText === undefined) {
      validationErrors.push("Missing required file: tests.json");
    } else {
      const tParsed = safeJsonParse(testsText);
      if (!tParsed.ok) {
        validationErrors.push(`tests.json JSON parse error: ${tParsed.error}`);
      }
    }

    const bundle = vfsToBundle(ctx.stagingVfs);
    const bundleCheck = validateBundle(bundle);
    if (!bundleCheck.valid) {
      for (const e of bundleCheck.errors) {
        if (!validationErrors.includes(e)) validationErrors.push(e);
      }
    }

    const entryFile =
      (typeof args.entryFile === "string" && args.entryFile.trim()) ||
      bundle.manifest?.entryFile ||
      `main.${bundle.manifest?.fileExt || "txt"}`;

    const entryObj = getFile(ctx.stagingVfs, entryFile);
    if (!entryObj) {
      validationErrors.push(`Entry file "${entryFile}" not found in workspace.`);
    }

    let entryResult = null;
    const testOutcomes = [];
    let passed = 0;
    let failed = 0;

    if (validationErrors.length === 0) {
      const entryRun = await runBundleAsync({
        compilerCode: bundle.compilerCode,
        runtimeCode: bundle.runtimeCode,
        source: entryObj.content,
        timeoutMs: 3000,
      });

      entryResult = {
        ok: entryRun.ok,
        entryFile,
        output: entryRun.output,
        views: summarizeViews(entryRun.views),
        hasTick: entryRun.hasTick,
        hasAction: entryRun.hasAction,
        steps: entryRun.steps,
        durationMs: entryRun.durationMs,
        error: formatErrorBrief(entryRun.error),
      };

      if (!entryRun.ok) {
        failed += 1;
      }

      const tests = Array.isArray(bundle.tests) ? bundle.tests : [];
      for (const t of tests) {
        const run = await runBundleAsync({
          compilerCode: bundle.compilerCode,
          runtimeCode: bundle.runtimeCode,
          source: String(t.code ?? ""),
          timeoutMs: 3000,
        });

        const reasons = [];
        const expectNoError = t.expectNoError !== false;
        if (expectNoError && !run.ok) {
          reasons.push(`Error at line ${run.error?.line ?? 1}: ${run.error?.message || "Runtime/compile error"}`);
        } else if (!expectNoError && run.ok) {
          reasons.push("Expected an error, but program succeeded without error.");
        }

        const outCheck = checkExpectedOutput(t.expectOutput, run.output);
        if (!outCheck.ok) {
          reasons.push(
            `Missing expected output: ${JSON.stringify(outCheck.missing)} (actual: ${JSON.stringify(run.output)})`
          );
        }

        const viewCheck = checkExpectedViews(t.expectViews, run.views);
        if (!viewCheck.ok) {
          reasons.push(viewCheck.reason);
        }

        const ok = reasons.length === 0;
        if (ok) passed += 1;
        else failed += 1;

        testOutcomes.push({
          name: String(t.name || "Unnamed Test"),
          ok,
          reasons,
          output: run.output.slice(0, 20),
          views: summarizeViews(run.views),
          error: formatErrorBrief(run.error),
        });
      }
    } else {
      failed = Math.max(1, validationErrors.length);
    }

    const total = testOutcomes.length;
    const ok = validationErrors.length === 0 && Boolean(entryResult?.ok) && failed === 0;

    const result = {
      ok,
      entryFile,
      passed,
      failed,
      total,
      validationErrors,
      entryResult,
      tests: testOutcomes,
    };

    ctx.lastTestResult = result;
    emit({
      type: "test_result",
      ok,
      passed,
      failed,
      total,
      entryFile,
      entryResult,
      tests: testOutcomes,
      validationErrors,
    });
    return result;
  }

  if (toolName === "complete_forge") {
    const summary = String(args.summary || "Language forged and verified.").trim();
    if (!ctx.lastTestResult) {
      return {
        ok: false,
        completed: false,
        error:
          "Cannot complete forge: compile_and_test has not passed since the last file write. Call compile_and_test first.",
      };
    }
    if (!ctx.lastTestResult.ok || ctx.lastTestResult.failed > 0) {
      return {
        ok: false,
        completed: false,
        error: `Cannot complete forge: verification failed (${ctx.lastTestResult.failed} failure(s)).\n${formatTestFailureSummary(ctx.lastTestResult)}`,
        lastTestResult: ctx.lastTestResult,
      };
    }
    return {
      ok: true,
      completed: true,
      summary,
    };
  }

  return { ok: false, error: `Unknown tool "${toolName}".` };
}

function buildSystemPrompt(stagingVfs) {
  const existingFiles = listFiles(stagingVfs);
  return [
    "You are the langbuildX Language Forge Agent.",
    "Design, build, verify, and repair a complete custom programming language bundle in the staging VFS.",
    "",
    "Workflow:",
    "1. Call `load_skill` for relevant skills on demand (e.g. `requirements-architect`, `compiler-engineer`, `domain-runtime-builder`, `ide-integrator`, `qa-verifier`).",
    "2. If the user's request is genuinely ambiguous, call `ask_clarification` with at most 3 short options-based questions.",
    "3. Call `write_files` (batched) to write:",
    "   - `language.manifest.json` (schemaVersion \"2.0\")",
    "   - `lang/compiler.js` (exports `compile(source, options)`)",
    "   - `lang/runtime.js` (exports `createRuntime(host)`)",
    "   - `tests.json` (array of `{ name, code, expectOutput?, expectViews?, expectNoError? }`)",
    "   - the entry file declared in `manifest.entryFile` (e.g. `main.<ext>`)",
    "4. Call `compile_and_test` to validate and execute the entry program + EVERY test in the isolated Web Worker.",
    `5. If any test or validation fails, make targeted fixes and re-run \`compile_and_test\` (max ${MAX_REPAIR_TURNS} repair turns).`,
    "6. Only after `compile_and_test` passes with 0 failures, call `complete_forge({ summary })`.",
    "",
    `Current workspace files: ${existingFiles.join(", ") || "(empty)"}`,
  ].join("\n");
}

const KNOWN_FAILOVER_PROVIDERS = Object.freeze([
  "puter",
  "openrouter",
  "custom",
  "local",
  "gemma-offline",
  "bridge",
]);

function formatFailoverShortReason(kind) {
  switch (kind) {
    case "billing_exhausted":
      return "out of credits";
    case "rate_limited":
      return "rate limited";
    case "auth_expired":
      return "auth expired";
    case "offline_network":
      return "offline/unreachable";
    case "model_error":
      return "model unavailable";
    default:
      return "provider error";
  }
}

function resolveProviderModel(providerId, routerContext = {}) {
  if (providerId === "puter") {
    return routerContext?.puterModel || DEFAULT_PUTER_MODEL;
  }
  if (providerId === "openrouter") {
    return routerContext?.openRouterModel || OPENROUTER_DEFAULT_MODEL;
  }
  if (providerId === "gemma-offline") {
    return routerContext?.gemmaModelId || "gemma-4-E2B";
  }
  if (providerId === "local") {
    return routerContext?.localServer?.modelId || routerContext?.engineConfig?.modelId || "local";
  }
  if (providerId === "custom") {
    return routerContext?.engineConfig?.modelId || "custom";
  }
  if (providerId === "bridge") {
    return "forge-bridge";
  }
  return "default";
}

function buildIsolatedTriedSet(activeProvider, triedProviders) {
  const isolated = new Set();
  if (triedProviders instanceof Set || Array.isArray(triedProviders)) {
    for (const id of triedProviders) {
      isolated.add(String(id));
    }
  }
  for (const id of KNOWN_FAILOVER_PROVIDERS) {
    if (id !== activeProvider) {
      isolated.add(id);
    }
  }
  isolated.delete(activeProvider);
  return isolated;
}

function buildHandoffPrompt({
  prompt,
  baseVfs,
  stagingVfs,
  lastTestResult,
  fromProvider,
  reason,
}) {
  const diff = computeFileDiff(baseVfs, stagingVfs);
  const diffByPath = new Map(diff.map((entry) => [entry.path, entry.status]));
  const fileLines = listFiles(stagingVfs)
    .sort((a, b) => a.localeCompare(b))
    .map((path) => {
      const content = contentOf(stagingVfs, path) ?? "";
      const status = diffByPath.get(path) || "unchanged";
      return `- ${path} (${status}, ${content.length} bytes)`;
    });

  let testStatusLine = "Not run yet since the latest file changes.";
  if (lastTestResult) {
    if (lastTestResult.ok) {
      testStatusLine = `PASSED (${lastTestResult.passed ?? 0}/${lastTestResult.total ?? 0} tests passed).`;
    } else {
      testStatusLine = `FAILED (${lastTestResult.passed ?? 0}/${lastTestResult.total ?? 0} passed, ${lastTestResult.failed ?? 0} failed):\n${formatTestFailureSummary(lastTestResult)}`;
    }
  }

  return [
    `Seamless handoff from ${formatProviderShortName(fromProvider)} (${reason}).`,
    "Continue the current language forge from the existing staging workspace without discarding prior work.",
    "",
    "Original user request:",
    prompt,
    "",
    "Files currently staged in staging VFS:",
    fileLines.length > 0 ? fileLines.join("\n") : "- (none)",
    "",
    "Latest compile_and_test status:",
    testStatusLine,
    "",
    "Instructions:",
    "- Inspect any staged files you need with `read_file` before editing.",
    "- Do NOT recreate already-complete valid files unnecessarily.",
    "- Finish remaining files with `write_files`, run `compile_and_test`, fix any failures, and call `complete_forge({ summary })` once tests pass.",
  ].join("\n");
}

function extractJsonOrCodeBlock(text, kind = "js") {
  const raw = String(text ?? "").trim();
  if (!raw) return "";
  const fenceRe =
    kind === "json"
      ? /```(?:json)?\s*([\s\S]*?)```/i
      : /```(?:javascript|js|mjs)?\s*([\s\S]*?)```/i;
  const match = raw.match(fenceRe);
  if (match && match[1]) return match[1].trim();
  return raw;
}

async function runBridgeSse({
  bridgeUrl,
  prompt,
  stagingVfs,
  currentBundle,
  mode,
  signal,
  onEvent,
  events,
  fetchFn,
  currentVfs,
}) {
  const cleanUrl = String(bridgeUrl || FORGE_BRIDGE_URL).trim().replace(/\/+$/, "");
  const fn = typeof fetchFn === "function" ? fetchFn : globalThis.fetch;
  if (typeof fn !== "function") {
    return { ok: false, error: "Fetch API unavailable for Forge Bridge.", events };
  }

  emitEvent(onEvent, events, {
    type: "status",
    phase: "bridge",
    message: `Connecting to Forge Bridge at ${cleanUrl}…`,
  });

  let res;
  try {
    res = await fn(`${cleanUrl}/forge`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        prompt,
        vfs: stagingVfs,
        bundle: currentBundle || null,
        mode,
      }),
      signal,
    });
  } catch (err) {
    if (err?.name === "AbortError" || signal?.aborted) {
      return { ok: false, aborted: true, error: "Forge cancelled.", events };
    }
    return { ok: false, error: err?.message || "Failed to connect to Forge Bridge.", events };
  }

  if (!res || !res.ok) {
    return {
      ok: false,
      error: `Forge Bridge returned HTTP ${res?.status ?? 0}.`,
      events,
    };
  }

  const reader = res.body?.getReader?.();
  if (!reader) {
    return { ok: false, error: "Forge Bridge did not return a readable SSE stream.", events };
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult = null;
  let nextVfs = stagingVfs;

  try {
    while (true) {
      if (signal?.aborted) {
        try {
          await reader.cancel();
        } catch {
          // Ignore cancel errors.
        }
        return { ok: false, aborted: true, error: "Forge cancelled.", events };
      }
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split(/\r?\n\r?\n/);
      buffer = chunks.pop() || "";

      for (const chunk of chunks) {
        const dataLines = chunk
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trim());
        if (dataLines.length === 0) continue;
        const payloadText = dataLines.join("\n");
        if (!payloadText || payloadText === "[DONE]") continue;
        const parsed = safeJsonParse(payloadText);
        if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") continue;

        const evt = parsed.value;
        emitEvent(onEvent, events, evt);

        if (evt.type === "file_written" && isSafePath(evt.path) && typeof evt.content === "string") {
          nextVfs = upsertFile(nextVfs, evt.path, evt.content);
        } else if (evt.type === "complete") {
          finalResult = evt;
          if (evt.stagingVfs && typeof evt.stagingVfs === "object") {
            nextVfs = createStagingVfs(evt.stagingVfs);
          }
        } else if (evt.type === "error") {
          return { ok: false, error: String(evt.error || evt.message || "Forge Bridge error."), events };
        }
      }
    }
  } catch (err) {
    if (err?.name === "AbortError" || signal?.aborted) {
      return { ok: false, aborted: true, error: "Forge cancelled.", events };
    }
    return { ok: false, error: err?.message || "Forge Bridge stream interrupted.", events };
  }

  if (!finalResult) {
    return { ok: false, error: "Forge Bridge stream ended before completion.", events };
  }

  const bundle = finalResult.bundle || vfsToBundle(nextVfs);
  const diff = Array.isArray(finalResult.diff) ? finalResult.diff : computeFileDiff(currentVfs, nextVfs);
  return {
    ok: true,
    summary: String(finalResult.summary || "Language forged via Forge Bridge."),
    stagingVfs: nextVfs,
    bundle,
    diff,
    testResults: finalResult.testResults || null,
    events,
  };
}

/**
 * Compact one-file-at-a-time phased mode tuned for Offline Gemma 4 (E2B / E4B).
 */
async function runPhasedOfflineMode({ prompt, ctx, invokeChat, signal, emit, currentVfs, events }) {
  const abortIfNeeded = () => {
    if (signal?.aborted) {
      return { ok: false, aborted: true, error: "Forge cancelled.", events };
    }
    return null;
  };

  const askSingleFile = async (systemText, userText, kind = "js") => {
    const res = await invokeChat({
      messages: [
        { role: "system", content: systemText },
        { role: "user", content: userText },
      ],
      stream: false,
      signal,
    });
    if (!res?.ok) {
      throw new Error(res?.error || "Model generation failed.");
    }
    return extractJsonOrCodeBlock(res.text, kind);
  };

  const ensureSkill = async (skillName) => {
    try {
      const r = await executeForgeTool("load_skill", { name: skillName }, ctx);
      if (r.ok) {
        return r.content.slice(0, 900);
      }
    } catch {
      // Optional skill fetch failure should not crash offline phased mode.
    }
    return "";
  };

  try {
    // Step 1: lang/compiler.js
    if (abortIfNeeded()) return abortIfNeeded();
    emit({ type: "status", phase: "compiler", message: "Building lang/compiler.js…" });
    const compilerSkill = await ensureSkill("compiler-engineer");
    let compilerCode = await askSingleFile(
      `Write ONLY valid JS for lang/compiler.js exporting \`compile(source, options)\` returning { ok, code, tokens, ast, lineMap, error }.\n${compilerSkill}`,
      `Language request: ${prompt}\nOutput only the JS code for lang/compiler.js.`,
      "js"
    );
    let compCheck = checkJsSyntax(compilerCode, "lang/compiler.js");
    if (!compCheck.ok) {
      emit({ type: "repair", turn: 1, maxTurns: MAX_REPAIR_TURNS, reason: compCheck.error });
      compilerCode = await askSingleFile(
        "Fix the JS syntax error in lang/compiler.js. Output only valid JS.",
        `Error: ${compCheck.error}\nCurrent code:\n${compilerCode}`,
        "js"
      );
    }
    await executeForgeTool("write_files", { files: [{ path: "lang/compiler.js", content: compilerCode }] }, ctx);

    // Step 2: lang/runtime.js
    if (abortIfNeeded()) return abortIfNeeded();
    emit({ type: "status", phase: "runtime", message: "Building lang/runtime.js…" });
    const runtimeSkill = await ensureSkill("domain-runtime-builder");
    let runtimeCode = await askSingleFile(
      `Write ONLY valid JS for lang/runtime.js exporting \`createRuntime(host)\` using host.print/host.log/host.view/host.canvas/host.audio.\n${runtimeSkill}`,
      `Language request: ${prompt}\nCompiler code:\n${compilerCode.slice(0, 1200)}\nOutput only JS for lang/runtime.js.`,
      "js"
    );
    let rtCheck = checkJsSyntax(runtimeCode, "lang/runtime.js");
    if (!rtCheck.ok) {
      emit({ type: "repair", turn: 1, maxTurns: MAX_REPAIR_TURNS, reason: rtCheck.error });
      runtimeCode = await askSingleFile(
        "Fix the JS syntax error in lang/runtime.js. Output only valid JS.",
        `Error: ${rtCheck.error}\nCurrent code:\n${runtimeCode}`,
        "js"
      );
    }
    await executeForgeTool("write_files", { files: [{ path: "lang/runtime.js", content: runtimeCode }] }, ctx);

    // Step 3: language.manifest.json
    if (abortIfNeeded()) return abortIfNeeded();
    emit({ type: "status", phase: "manifest", message: "Building language.manifest.json…" });
    let manifestText = await askSingleFile(
      `Output ONLY valid JSON for language.manifest.json with schemaVersion "${MANIFEST_SCHEMA_VERSION}", name, domain, description, fileExt, entryFile, interactive, syntax, snippets, docsMarkdown.`,
      `Language request: ${prompt}\nOutput only JSON.`,
      "json"
    );
    let manifestCheck = safeJsonParse(manifestText);
    if (!manifestCheck.ok || !validateManifest(manifestCheck.value).valid) {
      const reason = manifestCheck.ok
        ? validateManifest(manifestCheck.value).errors.join("; ")
        : manifestCheck.error;
      emit({ type: "repair", turn: 1, maxTurns: MAX_REPAIR_TURNS, reason });
      manifestText = await askSingleFile(
        `Fix language.manifest.json JSON so schemaVersion is "${MANIFEST_SCHEMA_VERSION}". Output only valid JSON.`,
        `Error: ${reason}\nCurrent:\n${manifestText}`,
        "json"
      );
    }
    await executeForgeTool("write_files", { files: [{ path: "language.manifest.json", content: manifestText }] }, ctx);

    const mObj = safeJsonParse(manifestText);
    const entryFile = (mObj.ok && typeof mObj.value?.entryFile === "string" && mObj.value.entryFile.trim())
      ? mObj.value.entryFile.trim()
      : "main.txt";

    // Step 4: Entry program
    if (abortIfNeeded()) return abortIfNeeded();
    emit({ type: "status", phase: "entry", message: `Building ${entryFile}…` });
    const entryCode = await askSingleFile(
      `Write ONLY a short working sample program in ${entryFile} for this language. No markdown prose.`,
      `Language request: ${prompt}\nManifest:\n${manifestText.slice(0, 800)}`,
      "text"
    );
    await executeForgeTool("write_files", { files: [{ path: entryFile, content: entryCode }] }, ctx);

    // Step 5: tests.json
    if (abortIfNeeded()) return abortIfNeeded();
    emit({ type: "status", phase: "tests", message: "Building tests.json…" });
    let testsText = await askSingleFile(
      "Output ONLY a valid JSON array for tests.json: [{ name, code, expectOutput?, expectViews?, expectNoError? }].",
      `Language request: ${prompt}\nSample program (${entryFile}):\n${entryCode.slice(0, 800)}\nOutput only JSON array.`,
      "json"
    );
    let testsCheck = safeJsonParse(testsText);
    if (!testsCheck.ok || !validateTests(testsCheck.value).valid) {
      const reason = testsCheck.ok
        ? validateTests(testsCheck.value).errors.join("; ")
        : testsCheck.error;
      emit({ type: "repair", turn: 1, maxTurns: MAX_REPAIR_TURNS, reason });
      testsText = await askSingleFile(
        "Fix tests.json so it is a valid JSON array of { name, code, expectOutput?, expectViews?, expectNoError? }.",
        `Error: ${reason}\nCurrent:\n${testsText}`,
        "json"
      );
    }
    await executeForgeTool("write_files", { files: [{ path: "tests.json", content: testsText }] }, ctx);

    // Step 6: Verify & targeted repair loop (up to MAX_REPAIR_TURNS)
    let testResult = await executeForgeTool("compile_and_test", { entryFile }, ctx);
    for (let turn = 1; turn <= MAX_REPAIR_TURNS && !testResult.ok; turn++) {
      if (abortIfNeeded()) return abortIfNeeded();
      const summary = formatTestFailureSummary(testResult);
      emit({ type: "repair", turn, maxTurns: MAX_REPAIR_TURNS, reason: summary });

      const targetPath = summary.includes("language.manifest.json")
        ? "language.manifest.json"
        : summary.includes("tests.json")
          ? "tests.json"
          : summary.includes("lang/runtime.js")
            ? "lang/runtime.js"
            : summary.includes(entryFile) && !summary.includes("compiler")
              ? entryFile
              : "lang/compiler.js";

      const currentText = contentOf(ctx.stagingVfs, targetPath) || "";
      const kind = targetPath.endsWith(".json") ? "json" : targetPath.endsWith(".js") ? "js" : "text";
      const patched = await askSingleFile(
        `Fix ${targetPath} to resolve the test/validation failure. Output only the complete fixed content of ${targetPath}.`,
        `Failure:\n${summary}\n\nCurrent ${targetPath}:\n${currentText}`,
        kind
      );
      await executeForgeTool("write_files", { files: [{ path: targetPath, content: patched }] }, ctx);
      testResult = await executeForgeTool("compile_and_test", { entryFile }, ctx);
    }

    const doneRes = await executeForgeTool(
      "complete_forge",
      { summary: `Forged ${entryFile} language in compact phased mode (${testResult.passed}/${testResult.total} tests passed).` },
      ctx
    );

    const bundle = vfsToBundle(ctx.stagingVfs);
    const diff = computeFileDiff(currentVfs, ctx.stagingVfs);
    if (!doneRes.ok) {
      emit({ type: "error", error: doneRes.error });
      return {
        ok: false,
        error: doneRes.error,
        stagingVfs: ctx.stagingVfs,
        bundle,
        diff,
        testResults: testResult,
        events,
      };
    }

    emit({ type: "complete", summary: doneRes.summary, testResults: testResult, diff });
    return {
      ok: true,
      summary: doneRes.summary,
      stagingVfs: ctx.stagingVfs,
      bundle,
      diff,
      testResults: testResult,
      events,
    };
  } catch (err) {
    if (err?.name === "AbortError" || signal?.aborted) {
      return { ok: false, aborted: true, error: "Forge cancelled.", events };
    }
    const msg = err?.message || "Offline phased forge failed.";
    emit({ type: "error", error: msg });
    return {
      ok: false,
      error: msg,
      stagingVfs: ctx.stagingVfs,
      bundle: vfsToBundle(ctx.stagingVfs),
      diff: computeFileDiff(currentVfs, ctx.stagingVfs),
      testResults: ctx.lastTestResult,
      events,
    };
  }
}

/**
 * Main entrypoint: Run the skill-driven multi-step Language Forge Agent.
 */
export async function runForgeAgent({
  prompt = "",
  currentVfs = null,
  currentBundle = null,
  routerContext = {},
  mode = "auto",
  signal,
  onEvent,
  onClarify,
  skillBaseUrl = "./skills",
  bridgeUrl,
  fetchFn,
  chatFn,
} = {}) {
  const events = [];
  const emit = (payload) => emitEvent(onEvent, events, payload);
  const cleanPrompt = String(prompt ?? "").trim();

  if (signal?.aborted) {
    return { ok: false, aborted: true, error: "Forge cancelled.", events };
  }

  if (!cleanPrompt) {
    return { ok: false, error: "Please describe the programming language you want to create.", events };
  }

  const baseVfs = currentVfs ? createStagingVfs(currentVfs) : createDefaultVfs(currentBundle);
  const stagingVfs = createStagingVfs(baseVfs);

  // Optional SSE Forge Bridge path (explicitly opted-in only)
  const explicitBridge =
    (typeof bridgeUrl === "string" && bridgeUrl.trim()) ||
    (routerContext?.brain === "bridge" ? routerContext.bridgeUrl || FORGE_BRIDGE_URL : "");
  if (explicitBridge) {
    return runBridgeSse({
      bridgeUrl: explicitBridge,
      prompt: cleanPrompt,
      stagingVfs,
      currentBundle,
      mode,
      signal,
      onEvent,
      events,
      fetchFn,
      currentVfs: baseVfs,
    });
  }

  const triedProviders = new Set();
  const failures = [];
  let skipCloud = false;

  const resolvedProvider = resolveActiveProvider({
    ...(routerContext || {}),
    triedProviders,
    skipCloud,
  });
  let activeProvider = resolvedProvider;

  if (!chatFn && resolvedProvider === "none") {
    const hasConfigured = Boolean(
      routerContext?.puterSignedIn ||
        routerContext?.openRouterConnected ||
        (routerContext?.engineConfig?.baseUrl && routerContext?.engineConfig?.modelId) ||
        routerContext?.localServer?.baseUrl ||
        routerContext?.gemmaReady
    );
    if (hasConfigured) {
      const exhaustedMsg = "All available AI providers are exhausted or offline.";
      emit({ type: "all_exhausted", failures, message: exhaustedMsg });
      return {
        ok: false,
        exhaustedAll: true,
        failures,
        stagingVfs,
        bundle: vfsToBundle(stagingVfs),
        diff: computeFileDiff(baseVfs, stagingVfs),
        error: exhaustedMsg,
        events,
      };
    }
    const error =
      routerContext?.isOnline === false
        ? "Offline with no cached model. Download or import Offline Gemma 4 in Engine Settings."
        : "No AI engine ready yet. Sign in with Puter or download Offline Gemma 4 in Engine Settings.";
    emit({ type: "error", error, needsEngine: true });
    return { ok: false, needsEngine: true, error, events };
  }

  const invokeChat = async (opts) => {
    const providerOverride = opts?.provider;
    const effectiveProvider =
      providerOverride && providerOverride !== "none"
        ? providerOverride
        : activeProvider !== "none"
          ? activeProvider
          : routerContext?.brain;
    if (typeof chatFn === "function") {
      return chatFn({
        ...opts,
        provider: effectiveProvider || "custom",
        routerContext: {
          ...routerContext,
          ...(effectiveProvider ? { brain: effectiveProvider } : {}),
        },
      });
    }
    return runChat({
      ...routerContext,
      ...opts,
      ...(effectiveProvider ? { brain: effectiveProvider } : {}),
    });
  };

  const ctx = {
    stagingVfs,
    loadedSkills: new Set(),
    skillBaseUrl,
    fetchFn,
    onClarify,
    emit,
    lastTestResult: null,
    signal,
  };

  // Offline Compact Phased Mode for Gemma 4 E2B / E4B
  const usePhased =
    mode === "phased" || (mode === "auto" && resolvedProvider === "gemma-offline");
  if (usePhased) {
    return runPhasedOfflineMode({
      prompt: cleanPrompt,
      ctx,
      invokeChat,
      signal,
      emit,
      currentVfs: baseVfs,
      events,
    });
  }

  // Online / Frontier batched tool-calling loop with mid-forge failover
  let messages = [
    { role: "system", content: buildSystemPrompt(ctx.stagingVfs) },
    { role: "user", content: cleanPrompt },
  ];

  let repairTurns = 0;
  const maxSteps = 20;

  emit({ type: "status", phase: "planning", message: "Starting Language Forge Agent…" });

  for (let step = 0; step < maxSteps; step++) {
    if (signal?.aborted) {
      return { ok: false, aborted: true, error: "Forge cancelled.", events };
    }

    let response = null;
    while (true) {
      if (signal?.aborted) {
        return { ok: false, aborted: true, error: "Forge cancelled.", events };
      }

      let thrownErr = null;
      try {
        response = await invokeChat({
          provider: activeProvider,
          messages,
          tools: FORGE_TOOLS,
          stream: false,
          signal,
          triedProviders:
            activeProvider && activeProvider !== "none"
              ? buildIsolatedTriedSet(activeProvider, triedProviders)
              : triedProviders,
        });
      } catch (err) {
        if (err?.userAborted === true || err?.name === "AbortError" || signal?.aborted) {
          return { ok: false, aborted: true, error: "Forge cancelled.", events };
        }
        thrownErr = err;
      }

      if (signal?.aborted) {
        return { ok: false, aborted: true, error: "Forge cancelled.", events };
      }

      if (!thrownErr && response && response.ok) {
        if (response.provider && response.provider !== "none") {
          activeProvider = response.provider;
        }
        break;
      }

      const failedProvider =
        response?.provider && response.provider !== "none"
          ? response.provider
          : activeProvider && activeProvider !== "none"
            ? activeProvider
            : "";

      const errToClassify =
        thrownErr ||
        response?.rawError ||
        Object.assign(new Error(response?.error || "AI request failed."), {
          status: response?.status,
          retryAfter: response?.retryAfter,
          headers: response?.headers,
          errorKind: response?.errorKind,
        });

      const classified = response?.classified || classifyAiError(errToClassify);

      if (failedProvider) {
        triedProviders.add(failedProvider);
        if (classified.shouldTripBreaker) {
          tripCircuitBreaker(failedProvider, classified);
        }
      }
      if (classified.skipRemainingCloud) {
        skipCloud = true;
      }

      failures.push({
        provider: failedProvider || "none",
        kind: classified.kind,
        status: classified.status,
        error: classified.message,
        classified,
      });

      const nextCandidates = buildFailoverChain({
        ...(routerContext || {}),
        triedProviders,
        skipCloud,
      });

      if (nextCandidates.length > 0) {
        const nextProvider = nextCandidates[0];
        const nextModel = resolveProviderModel(nextProvider, routerContext);
        const shortReason = formatFailoverShortReason(classified.kind);
        const fromLabel = formatProviderShortName(failedProvider || "AI");
        const toLabel = formatProviderShortName(nextProvider);

        emit({
          type: "provider_switched",
          from: failedProvider || "none",
          to: nextProvider,
          kind: classified.kind,
          reason: classified.message,
          model: nextModel,
          message: `${fromLabel} ${shortReason} → switched to ${toLabel} (${nextModel})`,
        });

        messages = [
          { role: "system", content: buildSystemPrompt(ctx.stagingVfs) },
          {
            role: "user",
            content: buildHandoffPrompt({
              prompt: cleanPrompt,
              baseVfs,
              stagingVfs: ctx.stagingVfs,
              lastTestResult: ctx.lastTestResult,
              fromProvider: failedProvider || "none",
              reason: shortReason,
            }),
          },
        ];

        activeProvider = nextProvider;
        response = null;
        continue;
      }

      const exhaustedMsg = "All available AI providers are exhausted or offline.";
      emit({
        type: "all_exhausted",
        failures,
        message: exhaustedMsg,
      });
      return {
        ok: false,
        exhaustedAll: true,
        failures,
        stagingVfs: ctx.stagingVfs,
        bundle: vfsToBundle(ctx.stagingVfs),
        diff: computeFileDiff(baseVfs, ctx.stagingVfs),
        testResults: ctx.lastTestResult,
        error: exhaustedMsg,
        events,
      };
    }

    const structuredCalls = Array.isArray(response.toolCalls) ? response.toolCalls : [];
    const toolCalls =
      structuredCalls.length > 0 ? structuredCalls : parseToolCallsFromText(response.text);

    if (toolCalls.length === 0) {
      // Nudge once if model stopped without completing the forge
      if (ctx.lastTestResult?.ok) {
        const autoDone = await executeForgeTool(
          "complete_forge",
          { summary: response.text || "Language forged and verified." },
          ctx
        );
        if (autoDone.ok) {
          const bundle = vfsToBundle(ctx.stagingVfs);
          const diff = computeFileDiff(baseVfs, ctx.stagingVfs);
          emit({ type: "complete", summary: autoDone.summary, testResults: ctx.lastTestResult, diff });
          return {
            ok: true,
            summary: autoDone.summary,
            stagingVfs: ctx.stagingVfs,
            bundle,
            diff,
            testResults: ctx.lastTestResult,
            events,
          };
        }
      }
      messages.push({ role: "assistant", content: String(response.text || "") });
      messages.push({
        role: "user",
        content:
          "Please use the available tools (`load_skill`, `write_files`, `compile_and_test`, `complete_forge`) to build and verify the language.",
      });
      continue;
    }

    messages.push({
      role: "assistant",
      content: String(response.text || ""),
      tool_calls: toolCalls,
    });

    for (let i = 0; i < toolCalls.length; i++) {
      if (signal?.aborted) {
        return { ok: false, aborted: true, error: "Forge cancelled.", events };
      }
      const tc = toolCalls[i];
      const tcId = tc.id || `call_${step}_${i}`;
      const tcName = tc.function?.name || tc.name || "";
      const tcArgs = tc.function?.arguments ?? tc.arguments ?? {};

      const toolResult = await executeForgeTool(tcName, tcArgs, ctx);

      messages.push({
        role: "tool",
        tool_call_id: tcId,
        name: tcName,
        content: JSON.stringify(toolResult),
      });

      if (tcName === "compile_and_test" && !toolResult.ok) {
        repairTurns += 1;
        emit({
          type: "repair",
          turn: repairTurns,
          maxTurns: MAX_REPAIR_TURNS,
          reason: formatTestFailureSummary(toolResult),
        });
        if (repairTurns > MAX_REPAIR_TURNS) {
          const errMsg = `Exceeded max repair turns (${MAX_REPAIR_TURNS}).\n${formatTestFailureSummary(toolResult)}`;
          emit({ type: "error", error: errMsg });
          return {
            ok: false,
            error: errMsg,
            stagingVfs: ctx.stagingVfs,
            bundle: vfsToBundle(ctx.stagingVfs),
            diff: computeFileDiff(baseVfs, ctx.stagingVfs),
            testResults: ctx.lastTestResult,
            events,
          };
        }
      }

      if (tcName === "complete_forge") {
        if (toolResult.ok && toolResult.completed) {
          const bundle = vfsToBundle(ctx.stagingVfs);
          const diff = computeFileDiff(baseVfs, ctx.stagingVfs);
          emit({
            type: "complete",
            summary: toolResult.summary,
            testResults: ctx.lastTestResult,
            diff,
          });
          return {
            ok: true,
            summary: toolResult.summary,
            stagingVfs: ctx.stagingVfs,
            bundle,
            diff,
            testResults: ctx.lastTestResult,
            events,
          };
        }
        // Rejected complete_forge counts as a repair prompt if tests exist and failed
        if (ctx.lastTestResult && !ctx.lastTestResult.ok) {
          repairTurns += 1;
          emit({
            type: "repair",
            turn: repairTurns,
            maxTurns: MAX_REPAIR_TURNS,
            reason: toolResult.error,
          });
          if (repairTurns > MAX_REPAIR_TURNS) {
            emit({ type: "error", error: toolResult.error });
            return {
              ok: false,
              error: toolResult.error,
              stagingVfs: ctx.stagingVfs,
              bundle: vfsToBundle(ctx.stagingVfs),
              diff: computeFileDiff(baseVfs, ctx.stagingVfs),
              testResults: ctx.lastTestResult,
              events,
            };
          }
        }
      }
    }
  }

  const timeoutMsg = "Forge agent reached step limit without passing verification.";
  emit({ type: "error", error: timeoutMsg });
  return {
    ok: false,
    error: timeoutMsg,
    stagingVfs: ctx.stagingVfs,
    bundle: vfsToBundle(ctx.stagingVfs),
    diff: computeFileDiff(baseVfs, ctx.stagingVfs),
    testResults: ctx.lastTestResult,
    events,
  };
}
