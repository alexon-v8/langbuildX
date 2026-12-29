/**
 * langbuildX — Virtual Multi-File Project Workspace (VFS v2)
 * Strictly zero-dependency ES2022 module.
 */

import { bundleToVfs, createEmptySkeleton, REQUIRED_BUNDLE_FILES } from "./lang-host.js";

export const VFS_STORAGE_KEY = "langbuildx_vfs_v2";

const PROTECTED_FILES = new Set([
  "language.manifest.json",
  "lang/compiler.js",
  "lang/runtime.js",
]);
const DEFAULT_ORDER = [...REQUIRED_BUNDLE_FILES];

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
  return "text";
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
  const fallbackActive = Object.keys(files).find((k) => !PROTECTED_FILES.has(k) && k !== "tests.json")
    ?? Object.keys(files)[0]
    ?? "language.manifest.json";
  const activeFile = typeof vfs?.activeFile === "string" && files[vfs.activeFile]
    ? vfs.activeFile
    : fallbackActive;
  return {
    version: 2,
    activeFile,
    files,
  };
}

/**
 * Create a VFS populated from a validated/raw language bundle object.
 */
export function createVfsFromBundle(bundle) {
  return cloneVfs(bundleToVfs(bundle));
}

/**
 * Create a default VFS: empty when called with no arguments, or populated from a bundle.
 */
export function createDefaultVfs(bundle = null) {
  if (bundle && typeof bundle === "object") {
    return createVfsFromBundle(bundle);
  }
  return createVfsFromBundle(createEmptySkeleton());
}

/**
 * Load persisted v2 VFS from localStorage, returning null if missing or invalid.
 * Intentionally ignores legacy v1 storage keys.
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
 * Persist v2 VFS to localStorage. Returns true on success.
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
 * Pure file rename. Protects language.manifest.json, lang/compiler.js, and lang/runtime.js.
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
 * Pure file deletion. Protects language.manifest.json, lang/compiler.js, and lang/runtime.js.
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
    next.activeFile = listFiles(next)[0] || "language.manifest.json";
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
  const slashIdx = cleanName.lastIndexOf("/");
  const hasExt = dotIdx > slashIdx + 1;
  const base = hasExt ? cleanName.slice(0, dotIdx) : cleanName;
  const ext = hasExt ? cleanName.slice(dotIdx) : "";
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
