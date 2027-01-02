# langbuildX

**A blank-slate, zero-dependency, offline-first host for designing, running, debugging, and sharing custom programming languages — with dual-mode Online Puter.js AI and Offline Gemma 4 (E2B / E4B).**

[![Status](https://img.shields.io/badge/Status-v0.1.0--beta-fbbf24?style=flat-square)](CHANGELOG.md)
[![Live Studio](https://img.shields.io/badge/Live%20Studio-GitHub%20Pages-6ea8fe?style=flat-square)](https://alexon-v8.github.io/langbuildX/)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero%20%2F%20No%20CDN-4ade80?style=flat-square)](#architecture)
[![Offline First](https://img.shields.io/badge/Offline--First-Web%20%7C%20Desktop%20%7C%20Android-fbbf24?style=flat-square)](#quickstart)
[![Tauri v2](https://img.shields.io/badge/Packaged%20With-Tauri%20v2-c084fc?style=flat-square)](#desktop-windows-macos-linux)
[![License: MIT](https://img.shields.io/badge/License-MIT-94a3b8?style=flat-square)](LICENSE)

**Open the Studio:** [https://alexon-v8.github.io/langbuildX/](https://alexon-v8.github.io/langbuildX/)

---

## Table of Contents

- [What is langbuildX?](#what-is-langbuildx)
- [Screenshots](#screenshots)
- [Beta Status & Known Limits](#beta-status--known-limits)
- [Key Features](#key-features)
- [Quickstart](#quickstart)
  - [Web (No Install)](#web-no-install)
  - [Run Locally](#run-locally)
  - [Desktop (Windows, macOS, Linux)](#desktop-windows-macos-linux)
  - [Android (.apk)](#android-apk)
- [Dynamic Language Bundle Contract (`.lbx`)](#dynamic-language-bundle-contract-lbx)
- [Host Primitives (Zero Hardcoded Domains)](#host-primitives-zero-hardcoded-domains)
- [Dual-Mode AI Backbone (Online Puter.js + Offline Gemma 4)](#dual-mode-ai-backbone-online-puterjs--offline-gemma-4)
- [Simple Mode vs Pro IDE Mode](#simple-mode-vs-pro-ide-mode)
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

## Screenshots

| Blank-Slate Launcher | Pro IDE Workbench | Engine Settings & Auto-Failover |
| --- | --- | --- |
| ![langbuildX Blank-Slate Launcher](docs/screenshots/launcher.png) | ![langbuildX Pro IDE Mode](docs/screenshots/pro-ide.png) | ![langbuildX Engine Settings Drawer](docs/screenshots/engine-drawer.png) |

---

## Beta Status & Known Limits

`langbuildX` is currently released as **`v0.1.0-beta`**. See [`CHANGELOG.md`](CHANGELOG.md) for release notes.

- **Web Beta ([GitHub Pages](https://alexon-v8.github.io/langbuildX/)):** Primary verified target — boots offline with zero CDN dependencies, zero external network requests, and full isolated Web Worker execution.
- **Desktop (`.exe`/`.msi`, `.dmg`/`.AppImage`) & Android (`.apk`) — Preview:** Tauri v2 builds are labeled **Preview** pending broader hardware-level OAuth loopback and `.lbx` file-association testing.
- **Offline Gemma 4 E2B / E4B — Experimental:** Browser WebGPU/OPFS inference requires WebGPU and sufficient device RAM (static hosts without COOP/COEP headers fall back to single-threaded WASM); native Desktop uses managed `litert-lm` / `llama-server`.

---

## Key Features

- **Zero Hardcoded Languages:** Pure blank-slate host that boots cleanly offline with **0 network requests and 0 console errors**.
- **4-File Dynamic Bundle Contract (`.lbx`):** Define any language — imperative, functional, declarative, visual, scientific, musical, or native-language Unicode — via `language.manifest.json`, `lang/compiler.js`, `lang/runtime.js`, and `tests.json`.
- **Isolated Web Worker Host (`src/sandbox-worker.js`):** Compiles and executes language bundles inside a dedicated Web Worker with zero DOM, `window`, or `window.__TAURI_INTERNALS__` access. Uses a line-anchored, comment/string/template-safe ES module export stripper inside a shadowed strict-mode factory.
- **4 Generic Host Primitives:** `host.print`/`host.log`, `host.canvas` (with optional 60fps `host.onTick` keyboard/pointer loop), offline WebAudio `host.audio`, and strictly sanitized declarative `host.view()` blocks (`cards`, `table`, `track`, `grid`, allowlisted `svg`, and interactive `controls` calling `host.onAction`).
- **Dual-Mode AI Backbone (`auto` switching):**
  - **Online AI via Puter.js (`src/ai-puter.js`):** Lazy-loaded only on user click or verified prior session restore (`navigator.onLine` + persisted flag). Uses `puter.ai.normalize = true`, streaming/non-streaming chat, native tool calling, and curated frontier coding models (`deepseek/deepseek-v4-pro`, `anthropic/claude-opus-5-5`, `openai/gpt-5.5`, `google/gemini-3.8-flash`, `z-ai/glm-5.4`).
  - **Offline Gemma 4 E2B / E4B (`src/ai-offline-gemma.js` + `src-tauri/src/ai_manager.rs`):** On-device WebGPU inference via lazy `@litert-lm/core` with hardware/RAM/`crossOriginIsolated` preflight checks, chunked streaming OPFS import (`file.stream()`, never `file.arrayBuffer()`), abortable streaming + JSON tool-call fallback, AND managed native **`litert-lm` / `llama-server`** launching in Tauri Desktop.
  - **Advanced Custom AI / Local Bridge (`src/ai-connector.js`):** Connect any OpenAI-compatible endpoint (`Ollama`, `LM Studio`, `llama-server`, `OpenRouter`, `NVIDIA NIM`, `DeepSeek`) with explicit **Scan Local Servers** discovery and session-only API key privacy.
- **Dual-Mode Workspace (`Simple` ↔ `Pro IDE`):** Calm 3-pane studio for writing and running programs, plus a 1-click VS Code-style workbench (`Ctrl+Alt+P`) with Explorer VFS, live `language.manifest.json` editing, dynamic highlighter, IntelliSense, Split Editor, Canvas Minimap, Command Palette, Test Explorer, and Bottom Workbench (`Problems`, `Output`, `Tokens & AST`, `Generated JS`, `REPL`).
- **Offline Persistence & Portable Exports:** Auto-saves to `localStorage` (`v2` keys), exports/imports `.lbx` bundles (with a **Trust & Run** confirmation banner for untrusted executable JS), and exports self-contained standalone **`.html`** apps bundling the sanitized `view()` renderer and `onTick` interactive canvas loop.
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

**langbuildX** includes a **Tauri v2** wrapper (`src-tauri/`) providing native Open/Save dialogs, CORS-free AI HTTP requests, `.lbx` file associations, a strict CSP (including `'wasm-unsafe-eval'` for LiteRT-LM WASM and Puter.js origins), and a managed local **`litert-lm` / `llama-server`** process supervisor (`AiRuntimeManager`).

Prerequisites: [Rust](https://rustup.rs/), Tauri v2 CLI (`cargo install tauri-cli`), and platform WebView libraries (on Debian/Ubuntu: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libgtk-3-dev libsoup-3.0-dev`).

```bash
cd src-tauri
cargo tauri dev     # run desktop window in development
cargo tauri build   # produce native installers (.exe/.msi, .dmg/.app, .AppImage/.deb)
```

> `src-tauri/build.rs` automatically syncs `../index.html`, `../styles.css`, `../src/`, and `../skills/` into `src-tauri/dist/` (`frontendDist: "./dist"`) so build artifacts are never recursively bundled.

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

1. **Console Stream:** `host.print(...args)` and `host.log(level, msg)`.
2. **2D Canvas & Optional 60fps Loop:**
   - `host.canvas.clear()`, `rect(x, y, w, h, color?)`, `circle(x, y, r, color?)`, `line(x1, y1, x2, y2, color?)`, `poly(points, color?)`, `text(x, y, str, color?, size?)`, `setStyle(opts)`.
   - `host.onTick((dt, input) => ...)` — keeps the worker alive for interactive 60fps loops receiving `dt`, `keysDown`, `keysPressed`, and `pointer: { x, y, down }`, with a per-tick `MAX_STEPS` guard and **Stop** / **Restart** controls.
3. **Offline WebAudio Synthesizer:** `host.audio.tone(freq, durationMs, wave, gain)`, `noise(durationMs, gain)`, and `sequence(events[])` synthesized on the main thread (gracefully silent in headless browsers).
4. **Sanitized Declarative `view()` Blocks & Actions:**
   Rendered via safe DOM/SVG builders (zero raw `innerHTML`) after strict main-thread validation via `sanitizeViewDescriptor()`:
   - `cards`: `{ type: "cards", title, items: [{ label, value, badge?, color? }] }`
   - `table`: `{ type: "table", title, columns: string[], rows: any[][] }`
   - `track`: `{ type: "track", title, segments: [{ text, label?, color? }] }`
   - `grid`: `{ type: "grid", title, rowHeaders?, colHeaders?, cells: [{ text, subtext?, color? }][] }`
   - `svg`: `{ type: "svg", title, width, height, elements: [{ tag, attrs }] }` (allowlist: `rect`, `circle`, `line`, `path`, `text`, `polygon`; rejects `on*`, `style`, `script`, `foreignObject`, and `javascript:` / `data:text/html` URIs)
   - `controls`: `{ type: "controls", title?, items: [{ id, label }] }` (clickable buttons invoking `host.onAction(id)` inside the worker; also accepts legacy `buttons`)

---

## Dual-Mode AI Backbone (Online Puter.js + Offline Gemma 4)

Open **Engine** in the Top Bar to manage all three tabs under the smart **`auto`** router (`src/ai-router.js`):

- **Default `auto` Switching:**
  - Listens live to `window` `online` / `offline` events and updates the Brain Pill automatically (`🌐 Puter: <model>`, `⚡ Offline: Gemma 4 E2B`, `🧠 Local Server`, `☁️ Custom API`).
  - Does **not** automatically probe closed localhost ports on boot, ensuring fresh offline loads produce **0 network requests and 0 console errors**.
  - Unified `runChat({ messages, tools, stream, signal, onToken })` routes transparently across every active provider.

### 1. Online (Puter.js) — `src/ai-puter.js`
- **Zero-Blocking Lazy Loader:** No static `<script src="https://js.puter.com/v2/">` in `index.html`. Loads lazily only on explicit user click or when `shouldAutoRestorePuter()` is `true` (`navigator.onLine === true` **and** persisted `langbuildx_puter_signed_in_v2` flag confirms a prior sign-in).
- **Curated Frontier Models:** `deepseek/deepseek-v4-pro`, `anthropic/claude-opus-5-5`, `openai/gpt-5.5`, `google/gemini-3.8-flash`, and `z-ai/glm-5.4` appear first alongside models returned by `puter.ai.listModels()`.
- **Normalized Chat & Tool Calling:** Always passes `normalize: true` (`puter.ai.normalize = true`), supports streaming and non-streaming responses, explicitly checks streamed chunks for provider error payloads, and maps `popup_blocked`, `auth_window_closed`, `not_available_in_app`, and restricted mobile WebView errors to plain-English guidance.

### 2. Offline (Gemma 4 E2B / E4B) — `src/ai-offline-gemma.js`
- **Models:**
  - **Gemma 4 E2B (Recommended):** `hf://litert-community/gemma-4-E2B-it-litert-lm` (~2.5 GB, 4 GB+ RAM)
  - **Gemma 4 E4B (Higher Quality):** `hf://litert-community/gemma-4-E4B-it-litert-lm` (~3.5 GB, displays an advisory on `< 8 GB` RAM devices)
- **Hardware Preflight & COOP/COEP Degradation:** Checks `navigator.gpu`, `navigator.deviceMemory`, OPFS availability, and `globalThis.crossOriginIsolated`. On static hosts without COOP/COEP headers (like GitHub Pages), displays a calm single-threaded WASM advisory instead of crashing.
- **Lazy `@litert-lm/core` Loader:** Checks vendored `./vendor/litert-lm/index.js` first, then optional online ESM import when triggered by the user.
- **Streaming OPFS Cache:** `importLocalLitertlm(file)` streams via `file.stream().getReader()` chunk-by-chunk into OPFS (never `file.arrayBuffer()`), supports byte-level progress bars, clean `AbortSignal` cancellation + partial cleanup, and **Delete Cached Model (Free GB)**.
- **Reliable Chat & Tool Calling:** Uses `engine.createConversation()` + `sendMessageStreaming()` + `conversation.cancel()`, with strict JSON tool-call extraction fallback (`parseToolCallsFromText()`).
- **Native Desktop Supervised Sidecar (`src-tauri/src/ai_manager.rs`):** Detects `litert-lm`, `llama-server`, and `ollama` binaries, exposes `start_managed_backend(backend, args)` with strict flag whitelists (shell metacharacter rejection & bounded ports `1024..=65535`), live log capture, and guaranteed child cleanup on `RunEvent::Exit`.

### 3. Advanced (Custom AI / Local Bridge) — `src/ai-connector.js`
- Connect any OpenAI-compatible local or cloud server (`Ollama`, `LM Studio`, `llama-server`, `OpenRouter`, `NVIDIA NIM`, `DeepSeek`), click **Scan Local Servers** on demand, view copyable Hugging Face `.gguf` commands, and keep API keys session-only (`sessionStorage`) unless **"Remember key in this browser"** is checked.

### 4. Skill-Driven Language Forge Agent (`src/forge-agent.js` & `skills/`)
Describe any language in plain English from the Blank-Slate Launcher or AI Architect drawer (e.g., genetics DNA/Punnett squares, 2D interactive game scripting, chemistry stoichiometry, digital logic gates):
- **Progressive-Disclosure Skills (`skills/`):** Five modular `SKILL.md` guides (`requirements-architect`, `compiler-engineer`, `domain-runtime-builder`, `ide-integrator`, `qa-verifier`) loaded on demand via `load_skill`.
- **Staging VFS & Isolated Worker Verification:** Every build runs in a cloned staging VFS (`write_files`, `read_file`, `compile_and_test`), enforcing `0` test failures inside the isolated Web Worker before `complete_forge` is accepted (with up to 4 self-repair turns).
- **Adaptive Execution:** Uses batched tool-calling on frontier Online/Custom models and a compact file-by-file phased loop on Offline Gemma 4 E2B/E4B.
- **Interactive & Safe UX:** Supports optional `ask_clarification` quick-pick cards (with **Skip & use best defaults**), **Cancel** (`AbortController`), a **Multi-File Diff & Apply** card (**Apply to Workspace** / **Discard**), 1-click **Undo Last Forge**, and iterative evolution of already-loaded languages.
- **Optional Local Antigravity SDK / ADK Bridges (`scripts/`):**
  - `python3 scripts/antigravity-forge-bridge.py` (Python **Google Antigravity SDK**)
  - `node scripts/adk-forge-bridge.mjs` (Node.js **@google/adk**)
  Both read the same `skills/` directory and stream SSE events on `POST http://127.0.0.1:8787/forge` (`GET /health` for status).

---

## Simple Mode vs Pro IDE Mode

Switch anytime between **Simple** and **Pro IDE** via the Top Bar toggle, bottom Status Bar, or `Ctrl+Alt+P` (persisted in `localStorage`). On narrow/mobile screens (`<= 960px`), the studio defaults to responsive **Build | Code | Output** tabs while keeping the Command Palette and themes accessible.

- **Simple Mode:** Dynamic **Language Guide** (`src/ui/language-guide.js`) with clickable snippets and Pro IDE links, synced code editor + Auto-Tests strip, and strict payload-validated Result pane (`print`/`log`, 60fps `canvas`, WebAudio, safe `view()` blocks).
- **Pro IDE Mode:** 48px Activity Bar (Explorer VFS, Language Guide, Cross-File Search & Replace, Run & Debug, Test Explorer, AI Architect, Engine & Theme Settings), multi-tab + Split Editor (`Ctrl+\`), dynamic manifest-driven highlighter (`src/ui/highlighter.js`), `Ctrl+Space` IntelliSense, Find & Replace (`Ctrl+F` / `Ctrl+H`), Canvas Minimap, Command Palette (`Ctrl+Shift+P` / `F1`), Bottom Workbench (`Ctrl+J`: `Problems`, `Output / Preview`, `Tokens & AST`, `Generated JS`, `Interactive REPL`), and 3 themes (**Soft Dark**, **VS Dark+**, **High-Contrast Light**).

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
- `langbuildx_brain_v2` — active AI brain mode
- `langbuildx_puter_signed_in_v2` — prior Puter.js session flag
- `langbuildx_gemma_cache_v2` — OPFS Gemma 4 cache metadata

- **Export / Import `.lbx` Bundle:** Portable JSON archive containing the 4-file bundle + user files. Imported bundles trigger a **Trust & Run** banner (with **Inspect in Pro IDE**) before executing `lang/compiler.js` or `lang/runtime.js`.
- **Download Standalone `.html`:** Self-contained offline HTML app embedding the generic Host Primitives runtime (including the sanitized `view()` renderer, `onTick` 60fps canvas loop, WebAudio synth, and `rt`/`__print`/`__step` bindings) plus the active language bundle and user program.
- **Reset Demo:** Clears local workspace state after confirmation and returns to the Blank-Slate Launcher.

---

## Architecture

```mermaid
flowchart LR
  VFS["vfs.js (v2)<br/>4-File Bundle + User Files"] --> HOST["lang-host.js<br/>Validation & SVG Sanitizer"]
  HOST --> WORKER["sandbox-worker.js<br/>Line-Anchored Export Stripper<br/>Shadowed Strict Factory"]
  WORKER --> PRIM["4 Generic Host Primitives<br/>print · 60fps canvas+input<br/>audio · view() + onAction"]
  PRIM --> OUT["output-panel.js<br/>Strict Payload Validation<br/>Safe DOM / SVG Builders"]
  ROUTER["ai-router.js (auto)<br/>Unified runChat()"] --> PUTER["ai-puter.js<br/>Lazy Puter.js (Online)"]
  ROUTER --> GEMMA["ai-offline-gemma.js<br/>LiteRT-LM OPFS (Offline)"]
  ROUTER --> CUSTOM["ai-connector.js<br/>OpenAI-Compatible API"]
  GEMMA --> TAURI["src-tauri/src/ai_manager.rs<br/>litert-lm / llama-server"]
  HOST --> EXP["storage.js (v2)<br/>.lbx & Standalone .html"]
  EXP --> PLAT["platform.js<br/>Web / Tauri v2 Bridge"]
```

---

## Project Structure

```text
langbuildX/
├── index.html                    # App shell, Blank-Slate Launcher, 3-tab Engine drawer & dialogs
├── styles.css                    # Soft Dark, VS Dark+, and High-Contrast Light themes
├── .nojekyll                     # Direct static serving on GitHub Pages
├── skills/                       # Progressive-disclosure compiler & runtime SKILL.md modules
│   ├── requirements-architect/SKILL.md
│   ├── compiler-engineer/SKILL.md
│   ├── domain-runtime-builder/SKILL.md
│   ├── ide-integrator/SKILL.md
│   └── qa-verifier/SKILL.md
├── scripts/                      # Optional local SSE Forge bridges
│   ├── antigravity-forge-bridge.py   # Python Google Antigravity SDK bridge
│   └── adk-forge-bridge.mjs          # Node.js @google/adk bridge
├── src/
│   ├── app.js                    # Boot controller, online/offline listeners, shortcuts & orchestration
│   ├── state.js                  # Central pub/sub store, undo stack & toast notifications
│   ├── lang-host.js              # Bundle contract, validator, skeleton & view/SVG sanitizer
│   ├── vfs.js                    # Multi-file virtual project workspace (v2) & search/replace
│   ├── sandbox.js                # Live worker session, runBundleAsync & Node sync fallback
│   ├── sandbox-worker.js         # Isolated Web Worker + line-anchored export stripper
│   ├── storage.js                # Persistence (v2), .lbx I/O & standalone .html exporter
│   ├── platform.js               # Unified Web / Tauri Desktop / Tauri Android bridge
│   ├── ai-puter.js               # Lazy Puter.js v2 provider (normalize: true, tools, streaming)
│   ├── ai-offline-gemma.js       # Offline Gemma 4 E2B/E4B (WebGPU, OPFS stream, tool fallback)
│   ├── ai-connector.js           # OpenAI-compatible HTTP client & local command builder
│   ├── ai-router.js              # Auto-switching router (v2), unified runChat & explicit scan
│   ├── forge-agent.js            # Skill-driven Language Forge Agent (staging VFS & Worker QA)
│   └── ui/
│       ├── language-guide.js     # Dynamic manifest-driven Language Guide & snippets
│       ├── editor-panel.js       # Code editor, line numbers, highlights & Auto-Tests strip
│       ├── output-panel.js       # Strict validator, safe view renderer, 60fps canvas & trust banner
│       ├── engine-drawer.js      # 3-tab Engine Drawer (Online Puter / Offline Gemma / Advanced)
│       ├── ai-panel.js           # AI Architect panel, live Brain Pill & online/offline cards
│       ├── pro-ide.js            # VS Code-style Pro IDE shell & VFS Explorer
│       ├── highlighter.js        # Manifest-driven syntax highlighter, IntelliSense & minimap
│       └── command-palette.js    # Fuzzy-searchable Command Palette dialog
└── src-tauri/
    ├── Cargo.toml                # Tauri v2 crate & platform-gated dependencies
    ├── build.rs                  # Syncs root web assets into src-tauri/dist/
    ├── tauri.conf.json           # CSP ('wasm-unsafe-eval', Puter.js), window & .lbx association
    ├── capabilities/
    │   ├── default.json          # Cross-platform dialog, fs & scoped http permissions
    │   └── desktop.json          # Desktop-only shell permissions
    ├── icons/                    # Generated PNG, ICO & ICNS brand icons
    └── src/
        ├── main.rs               # Desktop entry point
        ├── lib.rs                # Managed HttpState, cancellation, file-open events & commands
        └── ai_manager.rs         # Desktop-gated litert-lm / llama-server lifecycle manager
```

---

## Security & Sandboxing

- **Dedicated Web Worker Isolation:** `lang/compiler.js`, `lang/runtime.js`, and user programs execute inside `src/sandbox-worker.js` with zero access to the main DOM, `window`, or `window.__TAURI_INTERNALS__`. Worker globals are explicitly shadowed without putting `eval` in strict-mode parameter lists.
- **Line-Anchored Export Stripper:** `stripModuleExports()` skips strings, template literals, `//` comments, and `/* */` comments before converting line-anchored ES exports into `module.exports` bindings.
- **Strict Main-Thread Validation & Zero Raw `innerHTML`:** Every worker message payload is validated for types, bounds, finite numbers, and string lengths. All `view()` blocks render via safe DOM/SVG APIs; `svg` enforces strict tag/attribute allowlists and rejects `on*`, `style`, `script`, `foreignObject`, and `javascript:` / `data:text/html` URIs.
- **Step Limits & Hard Timeout:** Per-run and per-tick `MAX_STEPS = 10,000` guards combine with a hard `worker.terminate()` timeout (`3,000ms` default for one-shot runs).
- **`.lbx` Trust Gate:** Imported `.lbx` bundles require explicit **Trust & Run** approval before executable compiler/runtime code runs.
- **Strict Tauri CSP & Safe Process Manager:** `src-tauri/tauri.conf.json` allows `'self'`, `'wasm-unsafe-eval'`, `https://js.puter.com`, `https://*.puter.com`, and `worker-src 'self' blob:` while enforcing `object-src 'none'`. `AiRuntimeManager` whitelists safe flags only, rejects shell metacharacters, validates numeric bounds, and kills tracked child processes on exit.
- **Zero-Noise Offline Boot:** Neither Puter.js nor localhost server discovery runs automatically on unauthenticated/offline boots. API keys stay in `sessionStorage` unless **"Remember key in this browser"** is explicitly checked.

---

## Troubleshooting & FAQ

- **Why does `langbuildX` make 0 network requests on fresh boot?**
  By design. Puter.js only loads after you click **Sign in with Puter** (or on a subsequent online visit after a prior sign-in), and local server discovery only runs when you click **Scan Local Servers**.
- **My browser says `crossOriginIsolated` is `false` on the Offline Gemma 4 tab.**
  Static hosts like GitHub Pages don't send COOP/COEP headers, so WASM runs in single-threaded mode (or may run slower). For full multi-threaded/native offline speed, use the Tauri Desktop app (`litert-lm` / `llama-server`).
- **Why does importing a 2.5 GB `.litertlm` file work without crashing the tab?**
  `importLocalLitertlm()` streams chunks directly via `file.stream().getReader()` into OPFS instead of loading the entire file into memory with `file.arrayBuffer()`.
- **Puter.js sign-in says popup blocked or unavailable inside a mobile WebView.**
  Allow popups for the site on desktop/mobile browsers, or switch straight to **Offline (Gemma 4)** or **Advanced (Custom AI / Local Bridge)** inside the Engine drawer.
- **CORS error connecting to local Ollama from the browser?**
  Start Ollama with `OLLAMA_ORIGINS=* ollama serve`, or use the native Tauri desktop app (no browser CORS limits).
