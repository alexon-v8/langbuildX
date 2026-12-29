#!/usr/bin/env node
/**
 * Local HTTP/SSE bridge connecting LangBuildX to Google ADK (@google/adk).
 *
 * Usage:
 *   node scripts/adk-forge-bridge.mjs
 *
 * Environment variables:
 *   HOST            Bind address (default: 127.0.0.1)
 *   PORT            Bind port    (default: 8787)
 *   GEMINI_API_KEY  API key for Gemini models
 *   ADK_MODEL       Optional model override (default: gemini-2.5-flash)
 *
 * Endpoints:
 *   GET  /health    Returns { ok: true, sdk: "@google/adk", skills: [...] }
 *   POST /forge     Streams Server-Sent Events (text/event-stream) matching the
 *                   unified LangBuildX Forge Agent event protocol.
 *   OPTIONS /*      CORS preflight for localhost, GitHub Pages, and Tauri origins.
 *
 * Install the SDK when ready to run real forge sessions:
 *   npm install @google/adk
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const SKILLS_DIR = path.resolve(__dirname, "../skills");

const SDK_PACKAGE_NAME = "@google/adk";
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number.parseInt(process.env.PORT || "8787", 10);
const DEFAULT_MODEL = process.env.ADK_MODEL || "gemini-2.5-flash";

const INSTALL_HINT =
  "Google ADK (@google/adk) is not installed. " +
  "Install it with `npm install @google/adk`, set GEMINI_API_KEY, and restart this bridge.";

const ALLOWED_ORIGIN_PATTERNS = [
  /^http:\/\/localhost(?::\d+)?$/,
  /^http:\/\/127\.0\.0\.1(?::\d+)?$/,
  /^https:\/\/localhost(?::\d+)?$/,
  /^https:\/\/127\.0\.0\.1(?::\d+)?$/,
  /^https:\/\/[a-zA-Z0-9-]+\.github\.io$/,
  /^tauri:\/\/localhost$/,
  /^https?:\/\/tauri\.localhost$/,
];

const SYSTEM_INSTRUCTIONS = `You are the LangBuildX Language Forge Agent running over the local Google ADK bridge.
Your job is to design, implement, verify, and refine custom domain-specific programming languages
inside an isolated virtual workspace using the provided tools and the Agent Skills in skills/.

Workflow:
1. Call load_skill for relevant skills before writing code (e.g. requirements-architect,
   compiler-engineer, domain-runtime-builder, ide-integrator, qa-verifier).
2. If the user's request is genuinely ambiguous, call ask_clarification once with concise options.
3. Inspect existing files with list_files and read_file when evolving an existing language.
4. Write all language bundle files (language.manifest.json, lang/compiler.js, lang/runtime.js,
   tests.json, and entry program main.<ext>) using write_files.
5. Call compile_and_test to validate bundle structure and manifest JSON before finishing.
6. Only call complete_forge once the bundle passes validation, summarizing the language and files.`;

/**
 * Parse minimal YAML frontmatter (key: value) from a SKILL.md string.
 */
function parseFrontmatter(text) {
  const meta = {};
  if (!text.startsWith("---")) {
    return { meta, body: text };
  }
  const endIdx = text.indexOf("---", 3);
  if (endIdx === -1) {
    return { meta, body: text };
  }
  const rawMeta = text.slice(3, endIdx);
  const body = text.slice(endIdx + 3).replace(/^\r?\n/, "");
  for (const rawLine of rawMeta.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    const value = line
      .slice(colonIdx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    meta[key] = value;
  }
  return { meta, body };
}

/**
 * Dynamically load metadata for all skills/<name>/SKILL.md files.
 */
function discoverSkills(skillsDir = SKILLS_DIR) {
  if (!fs.existsSync(skillsDir) || !fs.statSync(skillsDir).isDirectory()) {
    return [];
  }

  const entries = fs.readdirSync(skillsDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const skills = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillMd = path.join(skillsDir, entry.name, "SKILL.md");
    if (!fs.existsSync(skillMd) || !fs.statSync(skillMd).isFile()) continue;

    let content = "";
    try {
      content = fs.readFileSync(skillMd, "utf8");
    } catch {
      continue;
    }

    const { meta, body } = parseFrontmatter(content);
    const preview = body.replace(/\s+/g, " ").trim().slice(0, 180);
    skills.push({
      name: meta.name || entry.name,
      folder: entry.name,
      description: meta.description || "",
      path: skillMd,
      preview,
      content,
    });
  }

  return skills;
}

function isOriginAllowed(origin) {
  if (!origin) return false;
  return ALLOWED_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin));
}

function applyCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (isOriginAllowed(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  } else if (!origin) {
    res.setHeader("Access-Control-Allow-Origin", "*");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With");
  res.setHeader("Access-Control-Max-Age", "600");
}

function sendJson(req, res, status, body) {
  const payload = JSON.stringify(body);
  applyCorsHeaders(req, res);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload, "utf8"),
  });
  res.end(payload);
}

function formatSseEvent(event) {
  return `data: ${JSON.stringify(event)}\n\n`;
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

async function tryImportAdk() {
  try {
    return await import(SDK_PACKAGE_NAME);
  } catch {
    return null;
  }
}

async function tryImportZod() {
  try {
    const mod = await import("zod");
    return mod.z || mod.default || null;
  } catch {
    return null;
  }
}

function validateStagingBundle(filesMap) {
  const required = ["language.manifest.json", "lang/compiler.js", "lang/runtime.js"];
  let passed = 0;
  const total = required.length + 1;
  const issues = [];

  for (const relPath of required) {
    const val = filesMap.get(relPath);
    if (typeof val === "string" && val.trim().length > 0) {
      passed += 1;
    } else {
      issues.push(`Missing or empty required file: ${relPath}`);
    }
  }

  const manifestRaw = filesMap.get("language.manifest.json") || "";
  if (manifestRaw) {
    try {
      const parsed = JSON.parse(manifestRaw);
      if (parsed && typeof parsed === "object" && parsed.name) {
        passed += 1;
      } else {
        issues.push("language.manifest.json must be a JSON object with a 'name' field");
      }
    } catch (err) {
      issues.push(`Invalid JSON in language.manifest.json: ${err.message}`);
    }
  } else {
    issues.push("Cannot parse language.manifest.json (file missing)");
  }

  const ok = passed === total && issues.length === 0;
  const summary = ok
    ? `Validated ${passed}/${total} bundle checks successfully.`
    : `Validation found ${issues.length} issue(s): ${issues.join("; ")}`;

  return { ok, passed, total, summary, issues };
}

function safeRelativePath(rawPath) {
  const normalized = path.posix.normalize(String(rawPath || "").replace(/\\/g, "/")).replace(/^\/+/, "");
  if (!normalized || normalized.startsWith("..") || normalized.includes("/../")) {
    return null;
  }
  return normalized;
}

/**
 * Execute a live forge session using @google/adk.
 */
async function runAdkForge({ adk, requestData, emit, abortController }) {
  const { LlmAgent, FunctionTool, InMemoryRunner, isFinalResponse } = adk;
  const prompt = String(requestData.prompt || "").trim();
  if (!prompt) {
    emit({ type: "error", message: "Request body must include a non-empty 'prompt'." });
    return;
  }

  const skills = discoverSkills(SKILLS_DIR);
  const skillsByName = new Map();
  for (const skill of skills) {
    skillsByName.set(skill.name, skill);
    skillsByName.set(skill.folder, skill);
  }

  const stagingFiles = new Map();
  if (requestData.files && typeof requestData.files === "object") {
    for (const [k, v] of Object.entries(requestData.files)) {
      const clean = safeRelativePath(k);
      if (clean && typeof v === "string") {
        stagingFiles.set(clean, v);
      }
    }
  }

  let finalResult = null;
  const z = await tryImportZod();
  const schemaOrUndefined = (builder) => (z ? builder(z) : undefined);

  const loadSkillTool = new FunctionTool({
    name: "load_skill",
    description: "Load the full SKILL.md instructions for a LangBuildX forge skill.",
    parameters: schemaOrUndefined((zod) => zod.object({ name: zod.string() })),
    execute: ({ name }) => {
      const skill = skillsByName.get(name);
      if (!skill) {
        const available = skills.map((s) => s.name).join(", ") || "(none found)";
        return { error: `Skill '${name}' not found. Available skills: ${available}` };
      }
      emit({ type: "skill_loaded", name: skill.name, preview: skill.preview });
      return { name: skill.name, content: skill.content };
    },
  });

  const listFilesTool = new FunctionTool({
    name: "list_files",
    description: "List all file paths currently present in the isolated staging workspace.",
    parameters: schemaOrUndefined((zod) => zod.object({})),
    execute: () => ({ files: Array.from(stagingFiles.keys()).sort() }),
  });

  const readFileTool = new FunctionTool({
    name: "read_file",
    description: "Read a file from the isolated staging workspace.",
    parameters: schemaOrUndefined((zod) => zod.object({ path: zod.string() })),
    execute: ({ path: filePath }) => {
      const clean = safeRelativePath(filePath);
      if (!clean || !stagingFiles.has(clean)) {
        return { error: `File not found: ${filePath}` };
      }
      return { path: clean, content: stagingFiles.get(clean) };
    },
  });

  const writeFilesTool = new FunctionTool({
    name: "write_files",
    description: "Write one or more files into the isolated staging workspace.",
    parameters: schemaOrUndefined((zod) =>
      zod.object({
        files_json: zod.string().describe("JSON object mapping relative file paths to contents."),
      }),
    ),
    execute: ({ files_json }) => {
      let parsed;
      try {
        parsed = typeof files_json === "string" ? JSON.parse(files_json) : files_json;
      } catch (err) {
        return { error: `Invalid JSON for write_files: ${err.message}` };
      }
      if (!parsed || typeof parsed !== "object") {
        return { error: "write_files expects a JSON object of { path: content }." };
      }
      const written = [];
      for (const [rawPath, content] of Object.entries(parsed)) {
        const clean = safeRelativePath(rawPath);
        if (!clean) continue;
        const text = typeof content === "string" ? content : JSON.stringify(content, null, 2);
        stagingFiles.set(clean, text);
        written.push(clean);
        emit({ type: "file_written", path: clean, size: Buffer.byteLength(text, "utf8") });
      }
      return { ok: true, written };
    },
  });

  const compileAndTestTool = new FunctionTool({
    name: "compile_and_test",
    description: "Validate the staged language bundle structure and manifest JSON.",
    parameters: schemaOrUndefined((zod) => zod.object({})),
    execute: () => {
      const result = validateStagingBundle(stagingFiles);
      emit({
        type: "test_result",
        ok: result.ok,
        passed: result.passed,
        total: result.total,
        summary: result.summary,
      });
      return result;
    },
  });

  const askClarificationTool = new FunctionTool({
    name: "ask_clarification",
    description: "Emit clarification questions to the client UI and continue with best defaults.",
    parameters: schemaOrUndefined((zod) => zod.object({ questions_json: zod.string() })),
    execute: ({ questions_json }) => {
      let questions;
      try {
        questions = JSON.parse(questions_json);
        if (!Array.isArray(questions)) questions = [questions];
      } catch {
        questions = [questions_json];
      }
      emit({ type: "clarification", questions });
      return {
        status: "forwarded",
        note: "Proceed with sensible, documented defaults in this non-blocking SSE stream.",
      };
    },
  });

  const completeForgeTool = new FunctionTool({
    name: "complete_forge",
    description: "Finalize the forge run after compile_and_test succeeds.",
    parameters: schemaOrUndefined((zod) =>
      zod.object({
        summary: zod.string(),
        explanation: zod.string().optional(),
      }),
    ),
    execute: ({ summary, explanation }) => {
      const validation = validateStagingBundle(stagingFiles);
      if (!validation.ok) {
        emit({
          type: "test_result",
          ok: false,
          passed: validation.passed,
          total: validation.total,
          summary: validation.summary,
        });
        return { ok: false, error: `Cannot complete forge yet: ${validation.summary}` };
      }
      finalResult = {
        ok: true,
        summary,
        explanation: explanation || summary,
        files: Object.fromEntries(stagingFiles.entries()),
      };
      return { ok: true, message: "Forge completed and accepted." };
    },
  });

  emit({
    type: "status",
    stage: "init",
    message: `Starting Google ADK agent (${skills.length} skill(s) discovered).`,
  });

  const agent = new LlmAgent({
    name: "langbuildx_forge_agent",
    model: requestData.model || DEFAULT_MODEL,
    instruction: SYSTEM_INSTRUCTIONS,
    tools: [
      loadSkillTool,
      listFilesTool,
      readFileTool,
      writeFilesTool,
      compileAndTestTool,
      askClarificationTool,
      completeForgeTool,
    ],
  });

  const runner = new InMemoryRunner({
    agent,
    appName: "langbuildx-forge-bridge",
  });

  const userId = "langbuildx-user";
  const session = await runner.sessionService.createSession({
    appName: "langbuildx-forge-bridge",
    userId,
  });

  const workspaceNote = stagingFiles.size
    ? `Existing workspace files: ${Array.from(stagingFiles.keys()).sort().join(", ")}`
    : "The workspace is currently empty (blank slate).";
  const fullPrompt = `${workspaceNote}\n\nUser request:\n${prompt}`;

  const accumulated = [];
  for await (const event of runner.runAsync({
    userId,
    sessionId: session.id,
    newMessage: { role: "user", parts: [{ text: fullPrompt }] },
  })) {
    if (abortController.signal.aborted) {
      return;
    }
    const parts = event?.content?.parts || [];
    for (const part of parts) {
      if (typeof part?.text === "string" && part.text.length > 0) {
        accumulated.push(part.text);
        emit({ type: "token", text: part.text });
      }
    }
    if (typeof isFinalResponse === "function" && isFinalResponse(event)) {
      break;
    }
  }

  if (abortController.signal.aborted) return;

  if (finalResult) {
    emit({ type: "complete", ...finalResult });
  } else {
    const validation = validateStagingBundle(stagingFiles);
    emit({
      type: "complete",
      ok: validation.ok,
      summary: validation.summary,
      files: Object.fromEntries(stagingFiles.entries()),
      explanation: accumulated.join("").trim() || validation.summary,
    });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = url.pathname;

  if (req.method === "OPTIONS") {
    applyCorsHeaders(req, res);
    res.writeHead(204, { "Content-Length": "0" });
    res.end();
    return;
  }

  if (req.method === "GET" && pathname === "/health") {
    const skills = discoverSkills(SKILLS_DIR);
    const adk = await tryImportAdk();
    sendJson(req, res, 200, {
      ok: true,
      sdk: SDK_PACKAGE_NAME,
      sdkInstalled: Boolean(adk),
      skills: skills.map((s) => ({
        name: s.name,
        description: s.description,
      })),
    });
    return;
  }

  if (req.method === "POST" && pathname === "/forge") {
    let requestData;
    try {
      requestData = await readJsonBody(req);
    } catch (err) {
      sendJson(req, res, 400, { ok: false, error: `Invalid JSON body: ${err.message}` });
      return;
    }

    if (!requestData || typeof requestData !== "object" || Array.isArray(requestData)) {
      sendJson(req, res, 400, { ok: false, error: "JSON body must be an object." });
      return;
    }

    const abortController = new AbortController();
    const cleanup = () => {
      if (!abortController.signal.aborted) {
        abortController.abort();
      }
    };
    req.on("close", cleanup);
    res.on("close", cleanup);

    applyCorsHeaders(req, res);
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const emit = (event) => {
      if (abortController.signal.aborted || res.writableEnded || res.destroyed) return;
      try {
        res.write(formatSseEvent(event));
      } catch {
        cleanup();
      }
    };

    try {
      const adk = await tryImportAdk();
      if (!adk) {
        emit({
          type: "status",
          stage: "preflight",
          message: "Checking Google ADK (@google/adk) availability...",
        });
        emit({ type: "error", message: INSTALL_HINT });
        return;
      }

      await runAdkForge({ adk, requestData, emit, abortController });
    } catch (err) {
      if (!abortController.signal.aborted) {
        emit({ type: "error", message: `ADK forge error: ${err?.message || String(err)}` });
      }
    } finally {
      req.off("close", cleanup);
      res.off("close", cleanup);
      if (!res.writableEnded) {
        res.end();
      }
    }
    return;
  }

  sendJson(req, res, 404, { ok: false, error: `Unknown route: ${pathname}` });
});

function shutdown() {
  process.stderr.write("\n[adk-bridge] Shutting down...\n");
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

const initialSkills = discoverSkills(SKILLS_DIR);
const initialAdk = await tryImportAdk();

server.listen(PORT, HOST, () => {
  console.log(`LangBuildX Google ADK Bridge listening on http://${HOST}:${PORT}`);
  console.log(`  GET  http://${HOST}:${PORT}/health`);
  console.log(`  POST http://${HOST}:${PORT}/forge  (SSE text/event-stream)`);
  console.log(`  Skills directory: ${SKILLS_DIR} (${initialSkills.length} skill(s) discovered)`);
  if (initialAdk) {
    console.log(`  SDK status: ${SDK_PACKAGE_NAME} is installed.`);
  } else {
    console.log("  SDK status: NOT installed.");
    console.log(`  Install hint: npm install ${SDK_PACKAGE_NAME}`);
  }
  console.log(`  Repo root: ${REPO_ROOT}`);
  console.log();
});
