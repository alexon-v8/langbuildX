# langbuildX

**A blank-slate, zero-dependency, offline-first host for designing, running, debugging, and sharing custom programming languages in any domain or human script.**

[![Live Studio](https://img.shields.io/badge/Live%20Studio-GitHub%20Pages-6ea8fe?style=flat-square)](https://alexon-v8.github.io/langbuildX/)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero%20%2F%20No%20CDN-4ade80?style=flat-square)](#architecture)
[![Offline First](https://img.shields.io/badge/Offline--First-Web%20%7C%20Desktop%20%7C%20Android-fbbf24?style=flat-square)](#quickstart)
[![Tauri v2](https://img.shields.io/badge/Packaged%20With-Tauri%20v2-c084fc?style=flat-square)](#desktop-windows-macos-linux)

**Open the Studio:** [https://alexon-v8.github.io/langbuildX/](https://alexon-v8.github.io/langbuildX/)

---

## Table of Contents

- [What is langbuildX?](#what-is-langbuildx)
- [Key Features](#key-features)
- [Quickstart](#quickstart)
  - [Web (No Install)](#web-no-install)
  - [Run Locally](#run-locally)
  - [Desktop (Windows, macOS, Linux)](#desktop-windows-macos-linux)
  - [Android (.apk)](#android-apk)
- [Dynamic Language Bundle Contract (`.lbx`)](#dynamic-language-bundle-contract-lbx)
- [Host Primitives (Zero Hardcoded Domains)](#host-primitives-zero-hardcoded-domains)
- [Simple Mode vs Pro IDE Mode](#simple-mode-vs-pro-ide-mode)
- [AI Engine Settings & Forge Agent](#ai-engine-settings--forge-agent)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Saving, Exporting & Sharing](#saving-exporting--sharing)
- [Architecture](#architecture)
- [Project Structure](#project-structure)
- [Security & Sandboxing](#security--sandboxing)
- [Troubleshooting & FAQ](#troubleshooting--faq)

---

## What is langbuildX?

**langbuildX** is a **blank-slate dynamic language host** — it ships with **zero hardcoded programming languages, zero fixed IR opcodes, and zero domain presets**. Every language loaded into the studio is a self-contained **4-file bundle** (`language.manifest.json`, `lang/compiler.js`, `lang/runtime.js`, and `tests.json`) plus user source files.

Start from an **Empty Skeleton** in the built-in Pro IDE, or import a portable **`.lbx`** language pack, and the studio automatically wires up:
- the **Language Guide** sidebar and clickable snippet cards,
- dynamic **syntax highlighting** and **`Ctrl+Space` IntelliSense**,
- an **isolated Web Worker sandbox** exposing 4 generic domain-agnostic primitives (`print`, 60fps `canvas` + input, offline WebAudio `audio`, and sanitized declarative `view` blocks),
- **Auto-Tests**, **Tokens & AST** inspection, and **standalone offline `.html` export**.

---

## Key Features

- **Zero Hardcoded Languages:** Pure blank-slate host that boots cleanly with zero presets and zero external network requests.
- **4-File Dynamic Bundle Contract (`.lbx`):** Define any language — imperative, functional, declarative, visual, scientific, musical, or native-language Unicode — via `language.manifest.json`, `lang/compiler.js`, `lang/runtime.js`, and `tests.json`.
- **Isolated Web Worker Host (`src/sandbox-worker.js`):** Compiles and executes language bundles inside a dedicated Web Worker with zero DOM, `window`, or `window.__TAURI_INTERNALS__` access. Uses a line-anchored, comment/string/template-safe ES module export stripper inside a shadowed strict-mode factory.
- **4 Generic Host Primitives:** `host.print`/`host.log`, `host.canvas` (with optional 60fps `host.onTick` keyboard/pointer loop), offline WebAudio `host.audio`, and strictly sanitized declarative `host.view()` blocks (`cards`, `table`, `track`, `grid`, allowlisted `svg`, and interactive `controls` calling `host.onAction`).
- **Dual-Mode Workspace (`Simple` ↔ `Pro IDE`):** Calm 3-pane studio for writing and running programs, plus a 1-click VS Code-style workbench (`Ctrl+Alt+P`) with Explorer VFS, live `language.manifest.json` editing, dynamic highlighter, IntelliSense, Split Editor, Canvas Minimap, Command Palette, Test Explorer, and Bottom Workbench (`Problems`, `Output`, `Tokens & AST`, `Generated JS`, `REPL`).
- **Offline Persistence & Portable Exports:** Auto-saves to `localStorage` (`v2` keys), exports/imports `.lbx` bundles (with a **Trust & Run** confirmation banner for untrusted executable JS), and exports self-contained standalone **`.html`** apps that include the sanitized `view()` renderer and `onTick` interactive canvas loop.
- **Universal AI Engine Connector:** Plug in any OpenAI-compatible local or cloud endpoint (`Ollama`, `LM Studio`, `llama-server`, `OpenRouter`, `NVIDIA NIM`, `DeepSeek`), with silent local server auto-discovery and session-only API key privacy by default.
- **Zero-CDN, Zero-NPM Web Core:** Vanilla HTML5, CSS3, ES2022 modules, system UI/monospace font stacks, inline SVGs, and synthesized WebAudio — no build step required.

---

## Quickstart

### Web (No Install)

Open the hosted app directly in any modern browser:

**[https://alexon-v8.github.io/langbuildX/](https://alexon-v8.github.io/langbuildX/)**

From the **Blank-Slate Launcher**:
- Click **Create Empty Skeleton in Pro IDE** to start authoring a custom language immediately with `language.manifest.json`, `lang/compiler.js`, `lang/runtime.js`, `tests.json`, and `main.txt`.
- Click **Open `.lbx` Language Pack** (or drag and drop a `.lbx` / `.json` file onto the workspace) to load an existing language bundle.

### Run Locally

Because langbuildX uses ES2022 modules and a Web Worker, serve it over a local HTTP server instead of opening `index.html` via `file://`:

```bash
git clone https://github.com/alexon-v8/langbuildX.git
cd langbuildX
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

### Desktop (Windows, macOS, Linux)

**langbuildX** includes a **Tauri v2** wrapper (`src-tauri/`) providing native Open/Save dialogs, CORS-free AI HTTP requests, `.lbx` file associations, a strict CSP, and a managed local `llama-server` supervisor (`AiRuntimeManager`).

Prerequisites: [Rust](https://rustup.rs/), Tauri v2 CLI (`cargo install tauri-cli`), and platform WebView libraries (on Debian/Ubuntu: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libgtk-3-dev libsoup-3.0-dev`).

```bash
cd src-tauri
cargo tauri dev     # run desktop window in development
cargo tauri build   # produce native installers (.exe/.msi, .dmg/.app, .AppImage/.deb)
```

> `src-tauri/build.rs` automatically syncs `../index.html`, `../styles.css`, and `../src/` into `src-tauri/dist/` (`frontendDist: "./dist"`) so build artifacts are never recursively bundled.

### Android (`.apk`)

Prerequisites: Android SDK + NDK with `ANDROID_HOME` configured and Rust Android targets installed.

```bash
cd src-tauri
cargo tauri android init
cargo tauri android dev
cargo tauri android build --apk
```

Desktop-only shell/sidecar functionality (`tauri-plugin-shell` and `AiRuntimeManager` process spawning) is strictly gated with `#[cfg(desktop)]`. The UI respects `viewport-fit=cover` and `env(safe-area-inset-*)` so top bars, mobile tabs, and dialogs stay clear of system bars.

---

## Dynamic Language Bundle Contract (`.lbx`)

Every language in **langbuildX** is a standard project bundle stored in the virtual filesystem (`src/vfs.js`) and exported/imported as a `.lbx` JSON archive. Core files (`language.manifest.json`, `lang/compiler.js`, `lang/runtime.js`) are protected from accidental deletion in the Explorer.

### 1. `language.manifest.json`

Describes the language metadata, IDE syntax tokens, clickable snippets, and documentation:

```json
{
  "schemaVersion": "2.0",
  "name": "My Language",
  "domain": "general",
  "description": "Short description shown in the Language Guide.",
  "fileExt": "txt",
  "entryFile": "main.txt",
  "interactive": false,
  "syntax": {
    "commentPrefix": "#",
    "keywords": ["let", "if", "repeat"],
    "types": ["num", "text"],
    "builtins": ["print"],
    "operators": ["+", "-", "*", "/", "="],
    "stringDelimiters": ["\""]
  },
  "snippets": [
    {
      "title": "Print text",
      "pattern": "print \"hello\"",
      "insertText": "print \"hello\"",
      "description": "Writes a line to console output"
    }
  ],
  "docsMarkdown": "# My Language\nWrite programs in `main.txt` and press **Run**."
}
```

### 2. `lang/compiler.js`

Pure JavaScript exporting `compile(source, options)`:

```js
export function compile(source, options) {
  // Transpile `source` into JS calling `rt.*` or `host.*`
  return {
    ok: true,
    code: "rt.print(\"Hello!\");",
    tokens: [],
    ast: [],
    lineMap: {},
    error: null, // or { line, col, message, hint }
  };
}
```

Supports `export function`, `export async function`, `export const`/`let`/`var`, `export default`, single/multi-line `export { a, b as c }`, and `module.exports`.

### 3. `lang/runtime.js`

Pure JavaScript exporting `createRuntime(host)`:

```js
export function createRuntime(host) {
  return {
    print(...args) {
      host.print(...args);
    },
  };
}
```

Compiled code receives `rt` (the object returned by `createRuntime(host)`), `runtime` (alias), `__print`, and `__step`.

### 4. `tests.json`

Array of automated verification tests runnable from the **Auto-Tests** strip and Pro IDE **Test Explorer**:

```json
[
  {
    "name": "Prints greeting",
    "code": "Hello world",
    "expectOutput": ["Hello world"],
    "expectNoError": true
  }
]
```

Supports `expectOutput`, `expectViews`, and `expectNoError`.

### 5. User Source Files

`main.<fileExt>` (matching `manifest.entryFile`) plus any additional helper files created in the Pro IDE Explorer.

---

## Host Primitives (Zero Hardcoded Domains)

Inside the isolated Web Worker (`src/sandbox-worker.js`), `createRuntime(host)` receives 4 generic, domain-agnostic primitives:

1. **Console Stream:**
   - `host.print(...args)` — prints formatted values to Output.
   - `host.log(level, msg)` — emits structured logs (`"info"`, `"warn"`, `"error"`).
2. **2D Canvas & Optional 60fps Loop:**
   - `host.canvas.clear()`, `rect(x, y, w, h, color?)`, `circle(x, y, r, color?)`, `line(x1, y1, x2, y2, color?)`, `poly(points, color?)`, `text(x, y, str, color?, size?)`, `setStyle(opts)`.
   - `host.onTick((dt, input) => ...)` — keeps the worker alive for interactive 60fps loops receiving `dt`, `keysDown`, `keysPressed`, and `pointer: { x, y, down }`, with a per-tick `MAX_STEPS` guard and **Stop** / **Restart** controls.
3. **Offline WebAudio Synthesizer:**
   - `host.audio.tone(freq, durationMs, wave, gain)` — `OscillatorNode` synthesis (zero external audio files).
   - `host.audio.noise(durationMs, gain)` — generated noise buffer bursts.
   - `host.audio.sequence(events[])` — scheduled note/noise sequences played safely on the main thread (gracefully silent in headless browsers).
4. **Sanitized Declarative `view()` Blocks & Actions:**
   Rendered exclusively through safe DOM/SVG builders (zero raw `innerHTML`) after strict main-thread validation via `sanitizeViewDescriptor()`:
   - `cards`: `{ type: "cards", title, items: [{ label, value, badge?, color? }] }`
   - `table`: `{ type: "table", title, columns: string[], rows: any[][] }`
   - `track`: `{ type: "track", title, segments: [{ text, label?, color? }] }` (sequences, timelines, token strips)
   - `grid`: `{ type: "grid", title, rowHeaders?, colHeaders?, cells: [{ text, subtext?, color? }][] }` (matrices, grids)
   - `svg`: `{ type: "svg", title, width, height, elements: [{ tag, attrs }] }` (strict allowlist: `rect`, `circle`, `line`, `path`, `text`, `polygon`; rejects `on*` handlers, `style`, `script`, `foreignObject`, and `javascript:` / `data:text/html` URIs)
   - `controls`: `{ type: "controls", title?, items: [{ id, label }] }` (clickable buttons invoking `host.onAction(id)` inside the worker; also accepts legacy `buttons` input key)

---

## Simple Mode vs Pro IDE Mode

Switch anytime between **Simple** and **Pro IDE** using the Top Bar toggle, bottom Status Bar, or `Ctrl+Alt+P` (persisted in `localStorage`). Switching modes preserves open code, loaded bundle state, and output. On narrow/mobile screens (`<= 960px`), the studio defaults to responsive **Build | Code | Output** tabs while keeping the Command Palette and theme switcher accessible.

- **Simple Mode:**
  - **Left Pane — Language Guide (`src/ui/language-guide.js`):** Renders whatever `language.manifest.json` defines: name, domain badge, description, clickable snippet cards (insert at editor cursor with flash), syntax reference, safe text-node `docsMarkdown`, and quick buttons to open `lang/compiler.js` and `lang/runtime.js` in Pro IDE.
  - **Center Pane — Editor:** Synced line numbers, active/error highlights, `Tab` → 2 spaces, and collapsible bottom strip (**Generated JS**, **Manifest JSON**, **Auto-Tests**).
  - **Right Pane — Result:** Strict payload-validated console stream, `320×240` interactive Canvas with 60fps loop controls, WebAudio playback, and safe declarative `view()` blocks.
- **Pro IDE Mode (`src/ui/pro-ide.js`):**
  - **Activity Bar (48px):** Explorer (VFS CRUD with protected core bundle files), Language Guide, Cross-File Search & Replace, Run & Debug, Test Explorer, AI Architect, and Engine & Theme Settings (**Soft Dark**, **VS Dark+**, **High-Contrast Light**).
  - **Multi-Tab + Split Editor (`Ctrl+\`):** Edit `main.<fileExt>`, `language.manifest.json`, `lang/compiler.js`, `lang/runtime.js`, `tests.json`, and custom helper files side-by-side.
  - **Dynamic Highlighting & IntelliSense (`src/ui/highlighter.js`):** Colors tokens directly from `manifest.syntax`, powers `Ctrl+Space` autocomplete from `manifest.snippets` and syntax tables, renders a toggleable Canvas Minimap, and supports Find & Replace (`Ctrl+F` / `Ctrl+H`).
  - **Bottom Workbench (`Ctrl+J`):** `Problems`, `Output / Preview`, `Tokens & AST`, `Generated JS`, and `Interactive REPL`.
  - **Command Palette (`Ctrl+Shift+P` / `F1`):** Fuzzy-searchable dialog executing studio actions by keyboard.

---

## AI Engine Settings & Forge Agent

Open **Engine** in the Top Bar to configure your AI backend:

- **Active Brain Selector:** Switch between `Built-In` (default placeholder), `Local Neural AI`, and `Custom OpenAI-Compatible API`.
- **Quick Presets:** `Ollama (Local)`, `LM Studio (Local)`, `llama-server (Local)`, `OpenRouter`, `NVIDIA NIM`, and `DeepSeek`, plus copy-ready launch commands for Hugging Face GGUF repos (e.g., `ggml-org/gemma-4-E2B-GGUF`) or local `.gguf` files.
- **Silent Local Auto-Discovery:** Non-blockingly probes `127.0.0.1:8080`, `localhost:11434`, and `127.0.0.1:1234` on startup.
- **Managed Desktop Sidecar (Tauri):** `AiRuntimeManager` validates launch args against a strict whitelist (`-m`, `-hf`, `--port`, `-c`, `-ngl`), captures logs, and terminates child processes cleanly on app exit.
- **API Key Privacy:** Unchecked keys stay in `sessionStorage` only and are never written to `localStorage` unless **"Remember key in this browser"** is explicitly checked.
- **Forge Agent Status:** The Blank-Slate prompt box and AI Architect drawer are ready to connect to any engine; automated full-bundle language generation (`language.manifest.json` + `lang/compiler.js` + `lang/runtime.js` + `tests.json`) is intentionally stubbed with an honest notice rather than returning fake replies.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Enter` / `Cmd+Enter` | Run current program |
| `Ctrl+Shift+A` / `Cmd+Shift+A` | Toggle AI Architect panel |
| `Ctrl+Alt+P` | Toggle **Simple** ↔ **Pro IDE** mode |
| `Ctrl+Shift+P` / `F1` | Open Command Palette |
| `Ctrl+Space` | Trigger IntelliSense autocomplete (Pro IDE) |
| `Ctrl+\` | Toggle Split Editor Right (Pro IDE) |
| `Ctrl+J` | Toggle Bottom Workbench Panel (Pro IDE) |
| `Ctrl+F` / `Ctrl+H` | Find / Replace in editor (Pro IDE) |
| `Tab` | Insert 2 spaces in code editor |
| `Esc` | Close active dialog, palette, drawer, or panel |

---

## Saving, Exporting & Sharing

All persistence keys are versioned to `v2`:
- `langbuildx_workspace_v2` — studio state & active bundle
- `langbuildx_vfs_v2` — virtual project files
- `langbuildx_brain_v2` — selected AI brain

- **Export `.lbx` Bundle:** Saves the complete 4-file dynamic language bundle plus user source files. On desktop (Tauri), `.lbx` files are associated with **langbuildX** so double-clicking opens them directly.
- **Import `.lbx` Bundle:** Use **Save/Export → Import Language** or drag and drop a `.lbx` / `.json` file onto the workspace. Because `.lbx` bundles include executable JavaScript (`lang/compiler.js` and `lang/runtime.js`), imported bundles display a **Trust & Run** confirmation banner (with **Inspect in Pro IDE**) before executing.
- **Download Standalone `.html`:** Generates a single, self-contained offline HTML file embedding the generic Host Primitives runtime (including the sanitized `view()` renderer, `onTick` 60fps canvas loop, WebAudio synth, and `rt`/`__print`/`__step` bindings) plus the active language's `lang/compiler.js`, `lang/runtime.js`, and user program.
- **Reset Demo:** Clears local workspace state after confirmation and returns to the Blank-Slate Launcher.

---

## Architecture

```mermaid
flowchart LR
  VFS["vfs.js (v2)<br/>language.manifest.json<br/>lang/compiler.js<br/>lang/runtime.js<br/>tests.json + main.*"] --> HOST["lang-host.js<br/>Bundle Validation &<br/>SVG/View Sanitizer"]
  HOST --> WORKER["sandbox-worker.js<br/>Line-Anchored Export Stripper<br/>Shadowed Strict Factory"]
  WORKER --> PRIM["4 Generic Host Primitives<br/>print · 60fps canvas+input<br/>audio · view() + onAction"]
  PRIM --> OUT["output-panel.js<br/>Strict Payload Validation<br/>Safe DOM / SVG Builders"]
  HOST --> UI["language-guide.js<br/>highlighter.js · pro-ide.js"]
  HOST --> EXP["storage.js (v2)<br/>.lbx & Standalone .html<br/>(incl. view() + onTick)"]
  EXP --> PLAT["platform.js<br/>Web / Tauri v2 Bridge"]
```

---

## Project Structure

```text
langbuildX/
├── index.html                    # App shell, Blank-Slate Launcher, dialogs & drawers
├── styles.css                    # Soft Dark, VS Dark+, and High-Contrast Light themes
├── .nojekyll                     # Direct static serving on GitHub Pages
├── src/
│   ├── app.js                    # Boot controller, shortcuts, top bar & mode orchestration
│   ├── state.js                  # Central pub/sub store, undo stack & toast notifications
│   ├── lang-host.js              # Bundle contract, validator, skeleton & view/SVG sanitizer
│   ├── vfs.js                    # Multi-file virtual project workspace (v2) & search/replace
│   ├── sandbox.js                # Live worker session, runBundleAsync & Node sync fallback
│   ├── sandbox-worker.js         # Isolated Web Worker + line-anchored export stripper
│   ├── storage.js                # Persistence (v2), .lbx I/O & standalone .html exporter
│   ├── platform.js               # Unified Web / Tauri Desktop / Tauri Android bridge
│   ├── ai-connector.js           # OpenAI-compatible HTTP client & local command builder
│   ├── ai-router.js              # Active brain router (v2) & silent local discovery
│   ├── ai-agent.js               # Forge Agent placeholder interface
│   └── ui/
│       ├── language-guide.js     # Dynamic manifest-driven Language Guide & snippets
│       ├── editor-panel.js       # Code editor, line numbers, highlights & Auto-Tests strip
│       ├── output-panel.js       # Strict validator, safe view renderer, 60fps canvas & trust banner
│       ├── engine-drawer.js      # Active Brain Selector & Engine Settings drawer
│       ├── ai-panel.js           # AI Architect panel & Forge Agent notice
│       ├── pro-ide.js            # VS Code-style Pro IDE shell & VFS Explorer
│       ├── highlighter.js        # Manifest-driven syntax highlighter, IntelliSense & minimap
│       └── command-palette.js    # Fuzzy-searchable Command Palette dialog
└── src-tauri/
    ├── Cargo.toml                # Tauri v2 crate & platform-gated dependencies
    ├── build.rs                  # Syncs root web assets into src-tauri/dist/
    ├── tauri.conf.json           # App identity, strict CSP, window & .lbx association
    ├── capabilities/
    │   ├── default.json          # Cross-platform dialog, fs & scoped http permissions
    │   └── desktop.json          # Desktop-only shell permissions
    ├── icons/                    # Generated PNG, ICO & ICNS brand icons
    └── src/
        ├── main.rs               # Desktop entry point
        ├── lib.rs                # Managed HttpState, cancellation, file-open events & commands
        └── ai_manager.rs         # Desktop-gated local llama-server lifecycle manager
```

---

## Security & Sandboxing

- **Dedicated Web Worker Isolation:** `lang/compiler.js`, `lang/runtime.js`, and user programs execute inside `src/sandbox-worker.js` with zero access to the main DOM, `window`, or `window.__TAURI_INTERNALS__`. Worker globals (`self`, `globalThis`, `fetch`, `XMLHttpRequest`, `importScripts`, `WebSocket`, `indexedDB`, `navigator`, `location`, `localStorage`, `sessionStorage`, `Function`, `postMessage`) are explicitly shadowed without putting `eval` in strict-mode parameter lists.
- **Line-Anchored Export Stripper:** `stripModuleExports()` skips strings, template literals, `//` comments, and `/* */` comments before converting line-anchored ES exports into `module.exports` bindings inside the shadowed factory.
- **Strict Main-Thread Validation & Zero Raw `innerHTML`:** Every worker message payload is validated for types, bounds, finite numbers, and string lengths on the main thread. All `view()` blocks render via safe DOM/SVG APIs; `svg` enforces strict tag/attribute allowlists and strips `on*`, `style`, `script`, `foreignObject`, and `javascript:` / `data:text/html` URIs.
- **Step Limits & Hard Timeout:** Per-run and per-tick `MAX_STEPS = 10,000` guards combine with a hard `worker.terminate()` timeout (`3,000ms` default for one-shot runs).
- **`.lbx` Trust Gate:** Imported `.lbx` bundles require explicit **Trust & Run** approval before executable compiler/runtime code runs (with **Inspect in Pro IDE** available beforehand).
- **Strict Native CSP & Managed Sidecar:** `src-tauri/tauri.conf.json` enforces a strict Content Security Policy (`default-src 'self'`, `script-src 'self'`, `worker-src 'self' blob:`, `object-src 'none'`). `AiRuntimeManager` whitelists safe flags only, rejects shell metacharacters, validates numeric bounds, and shuts down child processes on app exit.
- **Safe Standalone Exports:** Exported `.html` files escape HTML entities and `</script` sequences, include the sanitized `view()` renderer and `onTick` loop, and make zero external network requests.

---

## Troubleshooting & FAQ

- **Why does `langbuildX` open to a blank launcher with no presets?**
  By design — langbuildX is a blank-slate dynamic host with zero hardcoded languages. Click **Create Empty Skeleton in Pro IDE** to build your own, or **Open `.lbx` Language Pack** to import a bundle.
- **Why do I see `ERR_CONNECTION_REFUSED` for ports `8080`, `11434`, or `1234` in the console?**
  On startup, non-blocking local server discovery checks those three default localhost ports for running `llama-server`, `Ollama`, or `LM Studio` servers. This is harmless when no local server is running.
- **CORS error connecting to local Ollama from the browser?**
  Start Ollama with `OLLAMA_ORIGINS=* ollama serve`, or use the native Tauri desktop app (which routes AI HTTP calls through `tauri-plugin-http` with no browser CORS limits).
- **Why does opening `index.html` directly via `file://` fail?**
  Browsers restrict ES2022 module imports and Web Workers on `file://`. Use the hosted [GitHub Pages site](https://alexon-v8.github.io/langbuildX/), run `python3 -m http.server 8000`, or use the native desktop app.
- **Audio commands don't play sound automatically?**
  Browsers require a user gesture to unlock `AudioContext`. Interact with the page (for example, click **Run** or a control button) and check system mute/volume settings.
