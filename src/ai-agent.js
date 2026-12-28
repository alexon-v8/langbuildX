/**
 * langbuildX — AI Language Architect Agent
 * Strictly zero-dependency ES2022 module.
 * Coordinates prompt building, strict JSON response parsing, rule diffing,
 * undo snapshots, and the self-repair verification loop against an
 * OpenAI-compatible /chat/completions endpoint.
 */

import { VALID_ACTIONS, VALID_OPERATORS, cloneIR, validateIR } from "./ir-schema.js";
import { compile } from "./compiler.js";
import { runInSandboxAsync } from "./sandbox.js";
import { normalizeBaseUrl } from "./ai-connector.js";
import { aiFetch } from "./platform.js";

export const MAX_REPAIR_RETRIES = 3;

export const STARTER_PROMPTS = [
  "Translate my keywords to Spanish",
  "Add a shout command that prints UPPERCASE",
  "Make a turtle graphics mini-language",
  "Make loops read repeat N times: and add a command to draw a house",
];

/**
 * Build the strict system prompt describing the langbuildX IR schema,
 * valid actions, operators, slot aliases, Unicode support, and raw JSON
 * response contract.
 */
export function buildSystemPrompt(currentIR) {
  const irJson = JSON.stringify(currentIR ?? {}, null, 2);

  return [
    "You are the langbuildX Language Architect. Your job is to evolve a custom programming language defined as a JSON Intermediate Representation (IR).",
    "",
    "STRICT OUTPUT CONTRACT:",
    "- Respond with ONLY a single raw JSON object.",
    "- Do NOT wrap your response in Markdown code fences (no ```json or ```).",
    "- Do NOT include any introductory or trailing prose.",
    "- Required top-level keys:",
    '  {',
    '    "explanation": "Brief plain-English summary of what changed",',
    '    "updatedIR": { /* full updated IR object */ },',
    '    "sampleProgram": "A runnable example program in the updated language"',
    '  }',
    "",
    "IR SCHEMA:",
    "- meta (object, required):",
    '  - name (non-empty string)',
    '  - version (string, optional)',
    '  - author (string, optional)',
    '  - caseSensitive (boolean, optional)',
    '  - commentPrefix (string, optional, e.g. "#" or "//")',
    '  - blockStyle ("indent" | "end_keyword", required)',
    '  - endKeyword (non-empty string, required when blockStyle is "end_keyword")',
    "- operators (object, required): maps canonical operator keys to non-empty surface keyword strings.",
    `  Valid operator keys: ${VALID_OPERATORS.join(", ")}`,
    "- rules (array, required): ordered list of rule objects:",
    '  - id (string, stable identifier for diffing)',
    `  - action (one of: ${VALID_ACTIONS.join(", ")})`,
    '  - pattern (non-empty string using {slot} placeholders)',
    '  - description (string, optional)',
    '  - example (string, optional)',
    '  - template (non-empty string, REQUIRED when action is "MACRO")',
    '  - expandMode ("source" | "js", optional for MACRO)',
    "- tests (array, optional): automated checks executed against the compiled language:",
    '  - name (non-empty string)',
    '  - code (string)',
    '  - expectedOutput (array of strings, matched exactly line-by-line)',
    "",
    "SLOT NAMES & ALIASES BY ACTION:",
    "- PRINT: {expr} (aliases: {value}, {message})",
    "- SET_VAR: {name} and {expr} (alias: {value})",
    "- IF: {cond} (alias: {condition})",
    "- ELSE: no slots",
    "- REPEAT_N: {count} (alias: {times})",
    "- WHILE: {cond} (alias: {condition})",
    "- CLEAR_CANVAS: no slots",
    "- DRAW_CIRCLE: {x}, {y}, {r} (alias: {size}), {color}",
    "- DRAW_RECT: {x}, {y}, {w}, {h}, {color}",
    "- DRAW_LINE: {x1}, {y1}, {x2}, {y2}, {color}",
    "- MACRO: any {slot} names used in its template.",
    '  - Source-level MACRO (default when template uses IR commands) expands recursively through the language rules; multi-line templates can use "\\n".',
    '  - JS-level MACRO (set expandMode: "js") emits JavaScript directly using runtime helpers __print(...), __canvas.clear(), __canvas.circle(x,y,r,color), __canvas.rect(x,y,w,h,color), __canvas.line(x1,y1,x2,y2,color), and Math. For example, a shout command can use expandMode: "js" and template: "__print(String({expr}).toUpperCase());".',
    "",
    "UNICODE & MATCHING RULES:",
    "- Keywords, patterns, operators, variable identifiers ({name}), and strings fully support Unicode (Spanish accents, Devanagari, Bengali, emojis, etc.).",
    "- Rules are matched top-to-bottom per line; place more specific patterns before broader ones.",
    "- Operator replacement is string-literal safe and uses Unicode word boundaries so variable names stay intact.",
    "- Keep all existing tests updated to match any renamed keywords, and ensure sampleProgram compiles and runs cleanly.",
    "- Do NOT invent actions outside the valid list above.",
    "",
    "CURRENT IR JSON:",
    irJson,
  ].join("\n");
}

/**
 * Strip accidental Markdown code fences and extract the outermost JSON object
 * when surrounded by minor prose.
 */
export function stripCodeFences(rawText) {
  if (typeof rawText !== "string") return "";
  let text = rawText.trim();

  // Strip wrapping ```json ... ``` or ``` ... ``` fences
  const fenceMatch = text.match(/^```(?:json|JSON)?\s*\r?\n?([\s\S]*?)\r?\n?```\s*$/);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  } else {
    // Handle a fenced block embedded inside minor surrounding prose
    const innerFence = text.match(/```(?:json|JSON)?\s*\r?\n?([\s\S]*?)\r?\n?```/);
    if (innerFence && innerFence[1].includes("{")) {
      text = innerFence[1].trim();
    }
  }

  // Safely extract the outermost { ... } JSON object respecting string literals
  const start = text.indexOf("{");
  if (start === -1) return text;

  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }

  if (end !== -1) {
    return text.slice(start, end + 1).trim();
  }

  // Fallback to last closing brace if stream appears slightly malformed
  const fallbackEnd = text.lastIndexOf("}");
  if (fallbackEnd > start) {
    return text.slice(start, fallbackEnd + 1).trim();
  }

  return text;
}

/**
 * Parse and validate an agent response payload.
 * Returns { ok: true, explanation, updatedIR, sampleProgram } or { ok: false, error }.
 */
export function parseAgentResponse(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    return { ok: false, error: "AI returned an empty response." };
  }

  const cleaned = stripCodeFences(rawText);
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      ok: false,
      error: `Response was not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "Top-level JSON response must be an object." };
  }

  if (typeof parsed.explanation !== "string") {
    return { ok: false, error: "Missing required string field 'explanation'." };
  }

  if (!parsed.updatedIR || typeof parsed.updatedIR !== "object" || Array.isArray(parsed.updatedIR)) {
    return { ok: false, error: "Missing required plain object field 'updatedIR'." };
  }

  if (typeof parsed.sampleProgram !== "string") {
    return { ok: false, error: "Missing required string field 'sampleProgram'." };
  }

  return {
    ok: true,
    explanation: parsed.explanation,
    updatedIR: parsed.updatedIR,
    sampleProgram: parsed.sampleProgram,
  };
}

function makeDiffEntry(rule, prevPattern) {
  const entry = {
    id: rule.id ?? "",
    action: rule.action ?? "",
    pattern: rule.pattern ?? "",
  };
  if (prevPattern !== undefined) {
    entry.prevPattern = prevPattern;
  }
  if (rule.template !== undefined) {
    entry.template = rule.template;
  }
  return entry;
}

/**
 * Compute a structured diff between two IR definitions.
 * Returns { added, updated, removed, metaChanged }.
 */
export function computeRuleDiff(prevIR, nextIR) {
  const added = [];
  const updated = [];
  const removed = [];
  const metaChanged = [];

  const prevMeta = prevIR?.meta ?? {};
  const nextMeta = nextIR?.meta ?? {};
  const metaKeys = ["name", "blockStyle", "endKeyword", "caseSensitive", "commentPrefix"];
  for (const key of metaKeys) {
    if (prevMeta[key] !== nextMeta[key]) {
      metaChanged.push(`${key}: ${JSON.stringify(prevMeta[key])} → ${JSON.stringify(nextMeta[key])}`);
    }
  }

  const prevOps = prevIR?.operators ?? {};
  const nextOps = nextIR?.operators ?? {};
  const opKeys = new Set([...Object.keys(prevOps), ...Object.keys(nextOps)]);
  for (const opKey of opKeys) {
    if (prevOps[opKey] !== nextOps[opKey]) {
      metaChanged.push(
        `operator "${opKey}": ${JSON.stringify(prevOps[opKey])} → ${JSON.stringify(nextOps[opKey])}`
      );
    }
  }

  const prevRules = Array.isArray(prevIR?.rules) ? prevIR.rules : [];
  const nextRules = Array.isArray(nextIR?.rules) ? nextIR.rules : [];

  const matchedPrev = new Set();
  const matchedNext = new Set();

  // Pass 1: Match rules by stable `id`
  const prevById = new Map();
  prevRules.forEach((rule, idx) => {
    if (rule && typeof rule.id === "string" && rule.id.trim()) {
      prevById.set(rule.id, { rule, idx });
    }
  });

  nextRules.forEach((nextRule, nextIdx) => {
    if (!nextRule || typeof nextRule.id !== "string" || !nextRule.id.trim()) return;
    const match = prevById.get(nextRule.id);
    if (!match || matchedPrev.has(match.idx)) return;

    matchedPrev.add(match.idx);
    matchedNext.add(nextIdx);

    const prevRule = match.rule;
    if (
      prevRule.action !== nextRule.action ||
      prevRule.pattern !== nextRule.pattern ||
      prevRule.template !== nextRule.template ||
      prevRule.expandMode !== nextRule.expandMode
    ) {
      updated.push(makeDiffEntry(nextRule, prevRule.pattern));
    }
  });

  // Pass 2: Fallback match when there is exactly one unmatched rule with the same `action`
  const unmatchedPrevByAction = new Map();
  prevRules.forEach((rule, idx) => {
    if (matchedPrev.has(idx) || !rule?.action) return;
    const list = unmatchedPrevByAction.get(rule.action) || [];
    list.push({ rule, idx });
    unmatchedPrevByAction.set(rule.action, list);
  });

  const unmatchedNextByAction = new Map();
  nextRules.forEach((rule, idx) => {
    if (matchedNext.has(idx) || !rule?.action) return;
    const list = unmatchedNextByAction.get(rule.action) || [];
    list.push({ rule, idx });
    unmatchedNextByAction.set(rule.action, list);
  });

  for (const [action, prevList] of unmatchedPrevByAction.entries()) {
    const nextList = unmatchedNextByAction.get(action);
    if (prevList.length === 1 && nextList && nextList.length === 1) {
      const { rule: prevRule, idx: prevIdx } = prevList[0];
      const { rule: nextRule, idx: nextIdx } = nextList[0];
      matchedPrev.add(prevIdx);
      matchedNext.add(nextIdx);

      if (
        prevRule.pattern !== nextRule.pattern ||
        prevRule.template !== nextRule.template ||
        prevRule.expandMode !== nextRule.expandMode
      ) {
        updated.push(makeDiffEntry(nextRule, prevRule.pattern));
      }
    }
  }

  // Remaining unmatched rules
  nextRules.forEach((rule, idx) => {
    if (!matchedNext.has(idx) && rule) {
      added.push(makeDiffEntry(rule));
    }
  });

  prevRules.forEach((rule, idx) => {
    if (!matchedPrev.has(idx) && rule) {
      removed.push(makeDiffEntry(rule));
    }
  });

  return { added, updated, removed, metaChanged };
}

/**
 * Create a deep-cloned snapshot suitable for one-click Undo.
 */
export function createUndoSnapshot(ir, code, presetId) {
  return {
    ir: cloneIR(ir),
    code: String(code ?? ""),
    presetId,
    savedAt: new Date().toISOString(),
  };
}

function outputsMatch(actual, expected) {
  if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
  if (actual.length !== expected.length) return false;
  return actual.every((line, i) => String(line) === String(expected[i]));
}

function isAbortError(err, signal) {
  return Boolean(signal?.aborted) || (err && typeof err === "object" && err.name === "AbortError");
}

function buildAuthHeaders(apiKey) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const cleanKey = typeof apiKey === "string" ? apiKey.trim() : "";
  if (cleanKey.length > 0) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  return headers;
}

/**
 * Run the AI Language Architect agent with automatic schema, compile, sandbox,
 * and test-suite verification plus up to MAX_REPAIR_RETRIES repair turns.
 */
export async function runArchitectAgent({ prompt, currentIR, engineConfig, signal, onStep } = {}) {
  const baseUrl = typeof engineConfig?.baseUrl === "string" ? engineConfig.baseUrl.trim() : "";
  const modelId = typeof engineConfig?.modelId === "string" ? engineConfig.modelId.trim() : "";

  if (!baseUrl || !modelId) {
    return {
      ok: false,
      aborted: false,
      attempt: 0,
      error: "Connect an AI Engine first.",
      lastDetails: "",
    };
  }

  let normalized;
  try {
    normalized = normalizeBaseUrl(baseUrl);
  } catch (err) {
    return {
      ok: false,
      aborted: false,
      attempt: 0,
      error: err instanceof Error ? err.message : String(err),
      lastDetails: "",
    };
  }

  const snapshotIR = cloneIR(currentIR);
  const messages = [
    { role: "system", content: buildSystemPrompt(snapshotIR) },
    { role: "user", content: String(prompt ?? "").trim() },
  ];

  const maxAttempts = 1 + MAX_REPAIR_RETRIES;
  let lastDetails = "";
  let lastAttempt = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    lastAttempt = attempt;

    if (signal?.aborted) {
      return { ok: false, aborted: true, error: "Request cancelled." };
    }

    onStep?.({
      stage: attempt === 1 ? "drafting" : "repairing",
      attempt,
      maxRetries: MAX_REPAIR_RETRIES,
      message:
        attempt === 1
          ? "Drafting language update…"
          : `Auto-repairing (retry ${attempt - 1} of ${MAX_REPAIR_RETRIES})…`,
    });

    let rawContent = "";
    try {
      const res = await aiFetch(`${normalized}/chat/completions`, {
        method: "POST",
        headers: buildAuthHeaders(engineConfig.apiKey),
        body: JSON.stringify({
          model: modelId,
          messages,
          temperature: 0.2,
        }),
        signal,
      });

      if (!res.ok) {
        lastDetails = `HTTP ${res.status} ${res.statusText || ""}`.trim();
        onStep?.({
          stage: "failed",
          attempt,
          maxRetries: MAX_REPAIR_RETRIES,
          message: `AI endpoint error (${lastDetails}).`,
        });
        return {
          ok: false,
          aborted: false,
          attempt,
          error: `AI endpoint returned an error (${lastDetails}).`,
          lastDetails,
        };
      }

      const data = await res.json();
      rawContent = data?.choices?.[0]?.message?.content;
      if (typeof rawContent !== "string") {
        throw new Error("Response JSON is missing choices[0].message.content string.");
      }
    } catch (err) {
      if (isAbortError(err, signal)) {
        return { ok: false, aborted: true, error: "Request cancelled." };
      }
      lastDetails = err instanceof Error ? err.message : String(err);
      onStep?.({
        stage: "failed",
        attempt,
        maxRetries: MAX_REPAIR_RETRIES,
        message: "Failed to reach the AI Engine.",
      });
      return {
        ok: false,
        aborted: false,
        attempt,
        error: "Could not complete the request to the AI Engine.",
        lastDetails,
      };
    }

    if (signal?.aborted) {
      return { ok: false, aborted: true, error: "Request cancelled." };
    }

    const parsed = parseAgentResponse(rawContent);
    if (!parsed.ok) {
      lastDetails = `JSON parse error: ${parsed.error}`;
      messages.push({ role: "assistant", content: rawContent });
      messages.push({
        role: "user",
        content: [
          "Your previous response could not be parsed as the required raw JSON object:",
          lastDetails,
          'Return ONLY raw JSON with keys "explanation" (string), "updatedIR" (object), and "sampleProgram" (string). No Markdown fences.',
        ].join("\n"),
      });
      continue;
    }

    const { explanation, updatedIR, sampleProgram } = parsed;

    onStep?.({
      stage: "validating",
      attempt,
      maxRetries: MAX_REPAIR_RETRIES,
      message: "Validating IR schema and compiling sample program…",
    });

    const issues = [];

    // 1. Validate IR schema
    const schemaCheck = validateIR(updatedIR);
    if (!schemaCheck.valid) {
      for (const errLine of schemaCheck.errors) {
        issues.push(`Schema error: ${errLine}`);
      }
    }

    // 2. Compile sampleProgram (only if schema is valid enough to compile)
    let compiledSample = null;
    if (schemaCheck.valid) {
      compiledSample = compile(sampleProgram, updatedIR);
      if (!compiledSample.ok) {
        const err = compiledSample.error;
        issues.push(
          `Sample compile error (line ${err?.line ?? "?"}): ${err?.message ?? "Unknown error"}`
        );
      }
    }

    // 3. Sandbox run of sampleProgram + IR tests
    let sampleRun = null;
    let passed = 0;
    const tests = Array.isArray(updatedIR.tests) ? updatedIR.tests : [];
    const details = [];

    if (schemaCheck.valid && compiledSample?.ok) {
      onStep?.({
        stage: "testing",
        attempt,
        maxRetries: MAX_REPAIR_RETRIES,
        message: `Running sample program and ${tests.length} test(s)…`,
      });

      sampleRun = await runInSandboxAsync(compiledSample.code);
      if (!sampleRun.ok) {
        const err = sampleRun.error;
        issues.push(
          `Sample runtime error (line ${err?.line ?? "?"}): ${err?.message ?? "Unknown error"}`
        );
      }

      for (const test of tests) {
        const compiledTest = compile(test.code, updatedIR);
        if (!compiledTest.ok) {
          const err = compiledTest.error;
          const msg = `Compile error on line ${err?.line ?? "?"}: ${err?.message ?? "Unknown error"}`;
          issues.push(`Test "${test.name}" failed — ${msg}`);
          details.push({ name: test.name, ok: false, error: msg, actual: [], expected: test.expectedOutput });
          continue;
        }

        const testRun = await runInSandboxAsync(compiledTest.code);
        if (!testRun.ok) {
          const err = testRun.error;
          const msg = `Runtime error on line ${err?.line ?? "?"}: ${err?.message ?? "Unknown error"}`;
          issues.push(`Test "${test.name}" failed — ${msg}`);
          details.push({ name: test.name, ok: false, error: msg, actual: testRun.output, expected: test.expectedOutput });
          continue;
        }

        if (outputsMatch(testRun.output, test.expectedOutput)) {
          passed += 1;
          details.push({ name: test.name, ok: true, error: null, actual: testRun.output, expected: test.expectedOutput });
        } else {
          const msg = `expected ${JSON.stringify(test.expectedOutput)}, got ${JSON.stringify(testRun.output)}`;
          issues.push(`Test "${test.name}" failed — ${msg}`);
          details.push({ name: test.name, ok: false, error: msg, actual: testRun.output, expected: test.expectedOutput });
        }
      }
    }

    if (issues.length === 0) {
      onStep?.({
        stage: "ready",
        attempt,
        maxRetries: MAX_REPAIR_RETRIES,
        message: "Verified and ready!",
      });

      return {
        ok: true,
        attempt,
        explanation,
        updatedIR,
        sampleProgram,
        diff: computeRuleDiff(currentIR, updatedIR),
        testResults: { passed, total: tests.length, details },
        sampleRun,
      };
    }

    lastDetails = issues.join("\n");
    messages.push({ role: "assistant", content: rawContent });
    messages.push({
      role: "user",
      content: [
        "Verification failed with the following errors. Fix all of them and return ONLY the corrected raw JSON object (no Markdown fences):",
        lastDetails,
      ].join("\n"),
    });
  }

  onStep?.({
    stage: "failed",
    attempt: lastAttempt,
    maxRetries: MAX_REPAIR_RETRIES,
    message: `Could not produce a verified update after ${maxAttempts} attempts.`,
  });

  return {
    ok: false,
    aborted: false,
    attempt: lastAttempt,
    error: `The AI could not produce a valid, passing language update after ${maxAttempts} attempts.`,
    lastDetails,
  };
}
