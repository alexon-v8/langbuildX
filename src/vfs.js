/**
 * langbuildX — Virtual Multi-File Project Workspace (VFS)
 * Strictly zero-dependency ES2022 module.
 */

export const VFS_STORAGE_KEY = "langbuildx_vfs_v1";

const PROTECTED_FILES = new Set(["main.lbx", "language.ir.json"]);
const DEFAULT_ORDER = ["main.lbx", "helpers.lbx", "language.ir.json", "tests.json"];

/**
 * Check whether a file is protected from rename or deletion.
 */
export function isProtectedFile(name) {
  return PROTECTED_FILES.has(String(name ?? "").trim());
}

function inferLanguage(name) {
  const lower = String(name ?? "").toLowerCase();
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "javascript";
  if (lower.endsWith(".md") || lower.endsWith(".txt")) return "text";
  if (lower.endsWith(".html")) return "html";
  if (lower.endsWith(".css")) return "css";
  return "lbx";
}

function normalizeFileName(raw) {
  const name = String(raw ?? "").trim().replace(/^\/+/, "");
  if (!name) {
    throw new Error("File name cannot be empty.");
  }
  if (name.includes("..") || name.includes("\\")) {
    throw new Error(`Invalid file name: "${name}".`);
  }
  return name;
}

function cloneVfs(vfs) {
  const files = {};
  const srcFiles = vfs && vfs.files && typeof vfs.files === "object" ? vfs.files : {};
  for (const [k, v] of Object.entries(srcFiles)) {
    files[k] = {
      content: typeof v === "string" ? v : String(v?.content ?? ""),
      language: typeof v === "object" && v?.language ? String(v.language) : inferLanguage(k),
      updatedAt: typeof v === "object" && typeof v?.updatedAt === "number" ? v.updatedAt : Date.now(),
    };
  }
  const activeFile = typeof vfs?.activeFile === "string" && files[vfs.activeFile]
    ? vfs.activeFile
    : (files["main.lbx"] ? "main.lbx" : Object.keys(files)[0] ?? "main.lbx");
  return {
    version: 1,
    activeFile,
    files,
  };
}

function makeHelpersStarter(ir) {
  const prefix = String(ir?.meta?.commentPrefix || "#").trim() || "#";
  const langName = String(ir?.meta?.name || "your language");
  const sampleRule = Array.isArray(ir?.rules) && ir.rules[0];
  const exampleLine = sampleRule?.example
    ? `${prefix} Example: ${sampleRule.example}`
    : `${prefix} Add reusable snippets here.`;
  return [
    `${prefix} helpers.lbx — starter notes & helper snippets for ${langName}`,
    `${prefix} Use this file to sketch patterns, edge cases, or alternate programs.`,
    exampleLine,
    "",
  ].join("\n");
}

/**
 * Create a fresh default VFS populated with main.lbx, helpers.lbx, language.ir.json, and tests.json.
 */
export function createDefaultVfs(ir = {}, mainCode = "") {
  const now = Date.now();
  const safeIr = ir && typeof ir === "object" ? ir : {};
  const tests = Array.isArray(safeIr.tests) ? safeIr.tests : [];
  return {
    version: 1,
    activeFile: "main.lbx",
    files: {
      "main.lbx": {
        content: String(mainCode ?? ""),
        language: "lbx",
        updatedAt: now,
      },
      "helpers.lbx": {
        content: makeHelpersStarter(safeIr),
        language: "lbx",
        updatedAt: now,
      },
      "language.ir.json": {
        content: JSON.stringify(safeIr, null, 2),
        language: "json",
        updatedAt: now,
      },
      "tests.json": {
        content: JSON.stringify(tests, null, 2),
        language: "json",
        updatedAt: now,
      },
    },
  };
}

/**
 * Load persisted VFS from localStorage, returning null if missing or invalid.
 */
export function loadVfs() {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(VFS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.files || typeof parsed.files !== "object") {
      return null;
    }
    if (Object.keys(parsed.files).length === 0) return null;
    return cloneVfs(parsed);
  } catch {
    return null;
  }
}

/**
 * Persist VFS to localStorage. Returns true on success.
 */
export function saveVfs(vfs) {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(VFS_STORAGE_KEY, JSON.stringify(cloneVfs(vfs)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Return sorted list of file names in the VFS.
 */
export function listFiles(vfs) {
  if (!vfs || !vfs.files || typeof vfs.files !== "object") return [];
  const names = Object.keys(vfs.files);
  const rank = (name) => {
    const idx = DEFAULT_ORDER.indexOf(name);
    return idx === -1 ? DEFAULT_ORDER.length : idx;
  };
  return names.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return a.localeCompare(b);
  });
}

/**
 * Return metadata & content object for a file, or null if not found.
 */
export function getFile(vfs, name) {
  if (!vfs || !vfs.files || typeof name !== "string") return null;
  const entry = vfs.files[name];
  if (!entry) return null;
  const content = typeof entry === "string" ? entry : String(entry.content ?? "");
  return {
    name,
    content,
    language: typeof entry === "object" && entry.language ? String(entry.language) : inferLanguage(name),
    protected: isProtectedFile(name),
    updatedAt: typeof entry === "object" && typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
  };
}

/**
 * Pure insert or update of a file's content. Returns a new VFS object.
 */
export function upsertFile(vfs, name, content = "") {
  const cleanName = normalizeFileName(name);
  const next = cloneVfs(vfs);
  next.files[cleanName] = {
    content: String(content ?? ""),
    language: next.files[cleanName]?.language || inferLanguage(cleanName),
    updatedAt: Date.now(),
  };
  return next;
}

/**
 * Pure file creation. Throws if the name is invalid or already exists.
 */
export function createFile(vfs, name, content = "") {
  const cleanName = normalizeFileName(name);
  const next = cloneVfs(vfs);
  if (Object.prototype.hasOwnProperty.call(next.files, cleanName)) {
    throw new Error(`File "${cleanName}" already exists.`);
  }
  next.files[cleanName] = {
    content: String(content ?? ""),
    language: inferLanguage(cleanName),
    updatedAt: Date.now(),
  };
  next.activeFile = cleanName;
  return next;
}

/**
 * Pure file rename. Protects main.lbx and language.ir.json.
 */
export function renameFile(vfs, oldName, newName) {
  const cleanOld = normalizeFileName(oldName);
  const cleanNew = normalizeFileName(newName);
  if (isProtectedFile(cleanOld)) {
    throw new Error(`Cannot rename protected file "${cleanOld}".`);
  }
  const next = cloneVfs(vfs);
  if (!Object.prototype.hasOwnProperty.call(next.files, cleanOld)) {
    throw new Error(`File "${cleanOld}" does not exist.`);
  }
  if (cleanOld === cleanNew) return next;
  if (Object.prototype.hasOwnProperty.call(next.files, cleanNew)) {
    throw new Error(`File "${cleanNew}" already exists.`);
  }
  const existing = next.files[cleanOld];
  delete next.files[cleanOld];
  next.files[cleanNew] = {
    content: existing.content,
    language: inferLanguage(cleanNew),
    updatedAt: Date.now(),
  };
  if (next.activeFile === cleanOld) {
    next.activeFile = cleanNew;
  }
  return next;
}

/**
 * Pure file deletion. Protects main.lbx and language.ir.json.
 */
export function deleteFile(vfs, name) {
  const cleanName = normalizeFileName(name);
  if (isProtectedFile(cleanName)) {
    throw new Error(`Cannot delete protected file "${cleanName}".`);
  }
  const next = cloneVfs(vfs);
  if (!Object.prototype.hasOwnProperty.call(next.files, cleanName)) {
    throw new Error(`File "${cleanName}" does not exist.`);
  }
  delete next.files[cleanName];
  if (next.activeFile === cleanName) {
    next.activeFile = next.files["main.lbx"] ? "main.lbx" : (listFiles(next)[0] || "main.lbx");
  }
  return next;
}

/**
 * Pure file duplication. Generates a unique copy name preserving extension.
 */
export function duplicateFile(vfs, name) {
  const cleanName = normalizeFileName(name);
  const next = cloneVfs(vfs);
  if (!Object.prototype.hasOwnProperty.call(next.files, cleanName)) {
    throw new Error(`File "${cleanName}" does not exist.`);
  }
  const dotIdx = cleanName.lastIndexOf(".");
  const base = dotIdx > 0 ? cleanName.slice(0, dotIdx) : cleanName;
  const ext = dotIdx > 0 ? cleanName.slice(dotIdx) : "";
  let candidate = `${base}.copy${ext}`;
  let counter = 2;
  while (Object.prototype.hasOwnProperty.call(next.files, candidate)) {
    candidate = `${base}.copy${counter}${ext}`;
    counter += 1;
  }
  next.files[candidate] = {
    content: next.files[cleanName].content,
    language: next.files[cleanName].language || inferLanguage(candidate),
    updatedAt: Date.now(),
  };
  next.activeFile = candidate;
  return next;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSearchRegex(query, { caseSensitive = false, regex = false } = {}) {
  if (typeof query !== "string" || query.length === 0) return null;
  const flags = caseSensitive ? "g" : "gi";
  try {
    return new RegExp(regex ? query : escapeRegExp(query), flags);
  } catch {
    return null;
  }
}

/**
 * Search across all project files.
 * Returns [{ file, line, column, preview, matchText }].
 */
export function searchProjectFiles(vfs, query, { caseSensitive = false, regex = false } = {}) {
  const re = buildSearchRegex(query, { caseSensitive, regex });
  if (!re) return [];

  const results = [];
  for (const fileName of listFiles(vfs)) {
    const file = getFile(vfs, fileName);
    if (!file) continue;
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(lineText)) !== null) {
        results.push({
          file: fileName,
          line: i + 1,
          column: match.index + 1,
          preview: lineText.trim().slice(0, 140),
          matchText: match[0],
        });
        if (match[0].length === 0) {
          re.lastIndex += 1;
        }
      }
    }
  }
  return results;
}

/**
 * Replace all matching occurrences across all project files.
 * Returns { vfs, totalReplacements }.
 */
export function replaceInProjectFiles(vfs, query, replacement = "", { caseSensitive = false, regex = false } = {}) {
  const re = buildSearchRegex(query, { caseSensitive, regex });
  if (!re) return { vfs: cloneVfs(vfs), totalReplacements: 0 };

  const next = cloneVfs(vfs);
  let totalReplacements = 0;
  const replStr = String(replacement ?? "");

  for (const fileName of listFiles(next)) {
    const content = next.files[fileName].content;
    re.lastIndex = 0;
    let fileCount = 0;
    const updated = regex
      ? content.replace(re, (...args) => {
          fileCount += 1;
          return replStr.replace(/\$(\d+|&)/g, (tok, group) => {
            if (group === "&") return args[0];
            const idx = Number(group);
            return idx > 0 && idx < args.length - 2 ? String(args[idx] ?? "") : tok;
          });
        })
      : content.replace(re, () => {
          fileCount += 1;
          return replStr;
        });

    if (fileCount > 0) {
      totalReplacements += fileCount;
      next.files[fileName] = {
        ...next.files[fileName],
        content: updated,
        updatedAt: Date.now(),
      };
    }
  }

  return { vfs: next, totalReplacements };
}
