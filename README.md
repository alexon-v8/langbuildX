# langbuildX

**Design, test, debug, and share your own programming language — visually, offline, and in any human language.**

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
- [Built-In Starter Languages](#built-in-starter-languages)
- [User Guide](#user-guide)
  - [Visual Grammar Builder](#visual-grammar-builder)
  - [Syntax Styles & Separators](#syntax-styles--separators)
  - [Interactive Runtimes](#interactive-runtimes)
  - [Custom Shortcuts & Actions](#custom-shortcuts--actions)
  - [Multilingual & Unicode Languages](#multilingual--unicode-languages)
- [3-Tier AI Architect](#3-tier-ai-architect)
- [Simple Mode vs Pro IDE Mode](#simple-mode-vs-pro-ide-mode)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Saving, Exporting & Sharing](#saving-exporting--sharing)
- [IR v2.0.0 Schema Overview](#ir-v200-schema-overview)
- [Architecture](#architecture)
- [Project Structure](#project-structure)
- [Security & Sandboxing](#security--sandboxing)
- [Troubleshooting & FAQ](#troubleshooting--faq)

---

## What is langbuildX?

**langbuildX** is a zero-dependency, offline-first language studio that runs directly in the browser, on the desktop, and on Android. It lets non-coders, educators, game makers, and tinkerers invent custom programming languages — using plain English, native Unicode scripts (Hindi, Bengali, Spanish, French, German, Japanese Romaji, or emojis), or completely custom syntax styles — and immediately execute real programs with rich interactive outputs.

Every language is stored as a portable, validated **Intermediate Representation (IR v2.0.0)** JSON document. Change a keyword in the visual builder and the compiler, live mini-previews, Cheat-Sheet strip, syntax highlighter, autocomplete suggestions, and error hints all update instantly.

---

## Key Features

- **Visual Grammar Builder:** Edit language rules using plain-English accordions, colored `{slot}` token pills, clickable **Insert `{slot}`** helper chips, live mini-previews, and collision / missing-slot warnings.
- **Multilingual & Unicode-Native:** Full UTF-8 support for non-Latin scripts and emojis using Unicode regex boundary lookarounds so variable names like `score` or `handle` are never corrupted by word-based operators.
- **Paradigm-Agnostic IR v2.0.0:** Build imperative scripts, branching interactive stories, arrow-chained data pipelines, WebAudio music sequencers, or reactive event/state rule engines — enabling only the capabilities your language needs.
- **Flexible Syntax Styles:** Switch between `Indentation`, `End Word` (`end` / `bas` / `khatam`), `Braces { }`, and `Section Headers [ ]`, plus inline `;` multi-statement lines and `->` arrow pipelines.
- **5 Built-In Interactive Runtimes:** 2D Canvas (`320×240`), Interactive Story Player, Sortable Data Tables & Inline SVG Bar Charts, Offline WebAudio Synthesizer & Beat Visualizer, and Reactive Event/State Simulator.
- **3-Tier Zero-Setup AI Architect:**
  1. **Built-In Auto-AI** (0 MB, instant, 100% offline) — translates keywords, switches syntax, scaffolds paradigms, adds commands, renames rules, and provides 1-click **Fix with Auto-AI** on syntax errors.
  2. **Local Neural AI** — silent discovery of running local servers (`llama-server`, `Ollama`, `LM Studio`) plus a managed desktop runtime (`AiRuntimeManager`).
  3. **Custom OpenAI-Compatible API** — connect any local or cloud endpoint (`OpenRouter`, `NVIDIA NIM`, `DeepSeek`, or self-hosted) with session-only API key privacy by default.
- **Dual-Mode Workspace (`Simple` ↔ `Pro IDE`):** Beginners get a calm 3-pane visual studio; power users toggle into a VS Code-style workbench with a multi-file virtual project explorer, dynamic IR-driven syntax highlighter, `Ctrl+Space` IntelliSense, Split Editor, Canvas Minimap, Command Palette, Interactive REPL, **Tokens & AST** inspector, and a **time-travel step-through debugger** (`Step Forward` / `Step Back` / `Continue` / `Watch`).
- **True Offline Exports:** Auto-saves to `localStorage`, exports/imports `.lbx` and `.langpack.json` packs, and exports standalone single-file `.html` apps that bundle only the lightweight runtime(s) needed by your language.
- **Zero-CDN, Zero-NPM Web Core:** Pure HTML5, CSS3, ES2022 modules, system UI/monospace font stacks, inline SVGs, and synthesized WebAudio — no build step required.

---

## Quickstart

### Web (No Install)

Open the hosted app directly in any modern browser:

**[https://alexon-v8.github.io/langbuildX/](https://alexon-v8.github.io/langbuildX/)**

On first visit, pick one of the 7 starter languages from the Welcome Launcher (or click **+ Start from scratch**) and press **Run** (`Ctrl+Enter` / `Cmd+Enter`).

### Run Locally

Because langbuildX uses ES2022 modules and a Web Worker, serve it over a local HTTP server instead of opening `index.html` via `file://`:

```bash
git clone https://github.com/alexon-v8/langbuildX.git
cd langbuildX
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

Any static server works (`npx serve`, `caddy file-server`, VS Code Live Server, etc.).

### Desktop (Windows, macOS, Linux)

**langbuildX** includes a **Tauri v2** wrapper (`src-tauri/`) that packages the exact same web frontend with native Open/Save dialogs, CORS-free AI HTTP requests, `.lbx` file associations, a strict CSP, and a managed local AI process supervisor.

Prerequisites: [Rust](https://rustup.rs/), Tauri v2 CLI (`cargo install tauri-cli`), and platform WebView libraries (on Debian/Ubuntu: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libgtk-3-dev libsoup-3.0-dev`).

```bash
cd src-tauri
cargo tauri dev     # run desktop window in development
cargo tauri build   # produce native installers (.exe/.msi, .dmg/.app, .AppImage/.deb)
```

> **Note:** `src-tauri/build.rs` automatically syncs `../index.html`, `../styles.css`, and `../src/` into `src-tauri/dist/` (`frontendDist: "./dist"`) so build artifacts are never recursively bundled.

### Android (`.apk`)

Prerequisites: Android SDK + NDK with `ANDROID_HOME` configured and Rust Android targets installed.

```bash
cd src-tauri
cargo tauri android init
cargo tauri android dev
cargo tauri android build --apk
```

Desktop-only shell/sidecar functionality (`tauri-plugin-shell` and `AiRuntimeManager` process spawning) is strictly gated with `#[cfg(desktop)]`, so Android builds stay clean. The UI respects `viewport-fit=cover` and `env(safe-area-inset-*)` so top bars, mobile **Build | Code | Output** tabs, and dialogs stay clear of system bars.

---

## Built-In Starter Languages

Pick any starter from the Welcome Launcher or the Top Bar preset menu. Loading a preset updates the rules, syntax style, editor code, Cheat-Sheet, and automatically switches the Result pane to the matching interactive view.

| Preset | Paradigm | Syntax Style | Interactive Output | Highlights |
| --- | --- | --- | --- | --- |
| **English-Like** | `procedural` | `indent` | Console Output | Plain-English keywords (`say`, `set ... to`, `if ... then`, `otherwise`, `repeat ... times`) and word operators (`plus`, `minus`, `greater than`, `and`, `or`). |
| **Hinglish** | `procedural` | `end_keyword` (`bas`) | Console Output | Hindi/English phrasing (`batao`, `rakho`, `agar ... to`, `warna`, `dohrao ... baar`, `jabtak`) closed with `bas`. |
| **Mini Game-Script** | `procedural` | `indent` | Canvas `320×240` + Output | Draws a night-sky scene with moon, starfield loop, planet orbs, and horizon line. |
| **QuestScript** | `story` | `section_headers` | Play Story | `[scene {id}]` headers, narration, flags (`has_key`), conditional choices, **Back** with flag restoration, and **Restart Story**. |
| **FlowData** | `pipeline` | `arrow` (`->`) | Data & Chart | Chained single-line pipelines (`table ... -> filter ... -> sort ... -> chart ...`) rendering sortable HTML tables, aggregate stat pills, and inline SVG bar charts. |
| **BeatLang** | `music` | `indent` | Audio Player | `tempo`, `note`, `chord`, `drum` (`kick` / `snare` / `hihat`), `rest`, and `loop` synthesized offline via WebAudio with a live beat visualizer. |
| **SmartHome Rules** | `rules` | `indent` | Event Simulator | `state` definitions, `when <event> -> set ...` triggers, clickable event buttons, live state cards, and history log. |

---

## User Guide

### Visual Grammar Builder

The Left Pane (or the **Grammar** sidebar view in Pro IDE mode) lets you shape every aspect of your language without touching JSON:

- **Language Purpose / Capabilities:** Toggle only the domains you want (`Logic`, `Canvas`, `Story`, `Data`, `Music`, `Events`). Unused capability accordions stay hidden to keep your workspace focused.
- **Quick Style Bar:** Toggle **Case Sensitive**, set a **Comment prefix** (`#`, `//`, `note:`), pick a **Block style**, and pick a **Statement separator** — with a live syntax preview badge.
- **Rule Cards:** Each card displays:
  - A plain-English title (e.g., *Show a message* instead of `PRINT`).
  - An editable **Pattern Input** (supports Unicode letters, marks, numbers, and emojis).
  - Colored **`{slot}` pills** parsed live from the pattern, plus clickable **Insert `{slot}`** helper chips so you never mistype braces.
  - A **live mini-preview** example generated from your active pattern (and synced to compiler error suggestions).
  - Friendly **warning badges** if a required `{slot}` is missing or if two active rules collide.
- **Sticky Cheat-Sheet Strip:** Click any active rule chip at the bottom of the Left Pane to insert a ready-to-run snippet right at your cursor in the editor.

**Friendly `{slot}` aliases:** The compiler automatically accepts intuitive slot names interchangeably — e.g., `PRINT` accepts `{expr}`, `{value}`, or `{message}`; `SET_VAR` accepts `{expr}` or `{value}`; `IF`/`WHILE` accept `{cond}` or `{condition}`; `REPEAT_N` accepts `{count}` or `{times}`; `DRAW_CIRCLE` accepts `{r}` or `{size}`.

### Syntax Styles & Separators

| Setting | Options | Example |
| --- | --- | --- |
| **Block Style** | `indent` | Indented child lines (2 spaces per `Tab`) |
| | `end_keyword` | Blocks closed by a custom keyword such as `end`, `bas`, or `khatam` (`ELSE` stays at the same depth as `IF`) |
| | `braces` | Configurable `openBlockToken` / `closeBlockToken` (default `{` / `}`, or `do` / `done`) |
| | `section_headers` | Headers like `[scene vault]` that close the previous section automatically |
| **Statement Separator** | `newline` | One statement per line (default) |
| | `semicolon` | Multiple statements per line: `set x = 1; set y = 2; say x + y` |
| | `arrow` | Chained pipeline steps: `table sales ... -> filter amount > 100 -> sort amount desc -> chart item amount` (automatically threads `__pipe`; literal `->` inside rule patterns is preserved) |
| **String Quotes** | `"` / `'` / `«»` | Configurable quoting style normalized during compilation |

**Balanced-delimiter slot matching:** Multi-slot commands respect nested `(...)`, `[...]`, and quoted string literals, so expressions like `circle (x + 10) 120 20 "#6ea8fe"` parse into the exact 4 intended slots.

**Scoped variables:** Compiled programs store variables in a null-prototype environment (`const __env = Object.create(null);`), so assigning a variable for the first time inside an `IF`, `ELSE`, `REPEAT_N`, or `WHILE` block never throws a `ReferenceError` when read or updated afterward. Property accesses like `obj.score` and string literals are preserved untouched.

### Interactive Runtimes

The Result Pane dynamically shows only the tabs relevant to your language's active capabilities:

- **Output:** Clean console output lines, human-friendly syntax/runtime error cards, and loop-guard notices with 1-click **Fix with Auto-AI**.
- **Canvas (`320×240`) / Both:** Renders `clear`, `circle`, `rect`, `line`, and `text` commands.
- **Play Story:** Interactive branching narrative with active flag badges, conditional choices (`ifFlag` / `setFlag`), **Back** (restores previous flags), and **Restart Story**.
- **Data & Chart:** Aggregate stat pill cards, clickable-header sortable HTML tables (numeric-aware asc/desc), and inline SVG bar charts with rounded bars, value labels, and hover tooltips.
- **Audio Player:** Pure offline WebAudio synthesizer (`OscillatorNode` triangle/sine mix with ADSR envelope for notes & chords; pitch-swept sine kick and generated noise-buffer snare/hi-hat). Unlocks `AudioContext` on **Play**, includes BPM badge, **Loop** toggle, **Play** / **Stop**, and a live animated beat visualizer that works even in headless or muted browsers.
- **Event Simulator:** Live key/value state cards with change-highlight pulse, clickable unique **Event Trigger** buttons, live event history log, and **Reset States**.

### Custom Shortcuts & Actions

Click **+ Create Custom Word / Shortcut** inside the **Custom Shortcuts** accordion to define reusable `MACRO` rules with `{slots}` pointing at existing rule patterns (for example, `shout {message}` → `say {message}`), or use `CUSTOM_ACTION` rules inside IR v2 packs. Source-level macro expansion includes a recursion depth guard (`MAX_MACRO_DEPTH = 8`).

### Multilingual & Unicode Languages

langbuildX handles Unicode letters, combining marks, numbers, and emojis in both rule keywords and variable names. Word-based operator replacement uses Unicode boundary lookarounds (`u` flag) outside quoted strings, so custom words like `or`, `and`, `aur`, or `योग` never corrupt identifiers or string text.

---

## 3-Tier AI Architect

Open **AI Architect** from the Top Bar or press `Ctrl+Shift+A` (`Cmd+Shift+A`). It never locks you behind an API key wall — you can always choose which brain is active via the **Brain Pill** or the **Active Brain Selector** at the top of **Engine Settings**:

1. **Tier 0 — Built-In Auto-AI (`⚡ Auto-AI (Offline)`, Default, 0 MB):**
   A fast, deterministic offline language synthesizer and repair engine. Every proposal runs through the real `validateIR → compile → sandbox test → Safe Apply Diff Card` pipeline.
   - **Translate keywords & operators:** Spanish, Hindi (Devanagari), Hinglish, Bengali, French, German, Japanese Romaji, and Emoji-Lang.
   - **Switch syntax styles:** e.g., *"Switch blocks to curly braces"*, *"Use `khatam` to close blocks"*, *"Use arrow pipelines"*.
   - **Scaffold new paradigms:** e.g., *"Make a music beat language"*, *"Make a cooking / quiz / story / game / data / math language"*.
   - **Add or rename commands:** e.g., *"Add a command called `shout` that prints uppercase"*, *"Change `say` to `whisper`"*.
   - **1-Click Smart Auto-Fix:** Clicking **Fix with Auto-AI** on a compile error card repairs closest-match typos, missing block closers (`bas` / `end` / `}`), and unclosed quotes automatically.
2. **Tier 1 — Local Neural AI:**
   - **Silent auto-discovery:** On startup, non-blockingly probes `http://127.0.0.1:8080/v1`, `http://localhost:11434/v1`, and `http://127.0.0.1:1234/v1`. When a local server responds, a **Local Neural AI Ready** pill offers a 1-click switch.
   - **Managed desktop runtime (Tauri):** Inside the desktop app, `AiRuntimeManager` detects `llama-server` / `ollama`, validates launch arguments against a strict flag whitelist (`-m`, `-hf`, `--port`, `-c`, `-ngl`), captures recent logs, polls `/v1/models`, and cleanly terminates the child process on app exit.
   - **Copy-ready commands:** In **Run Local Weights**, enter any Hugging Face GGUF repo ID (e.g., `ggml-org/gemma-4-E2B-GGUF`) or local `.gguf` file path to generate `llama-server` and `ollama run hf.co/...` commands with **Copy** buttons and a **Connect to localhost:8080** shortcut.
3. **Tier 2 — Custom OpenAI-Compatible API:**
   - One-click Quick Presets for **Ollama (Local)**, **LM Studio (Local)**, **llama-server (Local)**, **OpenRouter**, **NVIDIA NIM**, and **DeepSeek**, or any custom base URL.
   - URL normalization preserves exact custom paths (only strips trailing slashes and appends `/models` or `/chat/completions`).
   - Searchable **Model ID** input (`<input list>`) supporting both fetched `/models` selection and manual fallback.
   - **Test Connection** pings `GET <url>/models` (free, zero tokens) and reports latency in `ms` or plain-English troubleshooting hints; optional **Ping Chat** verifies `/chat/completions`.
   - **Safe AI Architect loop:** Neural proposals return strict JSON `{ explanation, updatedIR, sampleProgram }`, strip accidental Markdown fences, validate/compile/test in the sandbox, automatically feed exact error lines back for up to **3 repair retries**, support **Cancel** (`AbortController` + native `cancel_ai_request`), present a **Safe Apply Preview Card** (`+ Added`, `~ Updated`, `- Removed`, test pass/fail count, **Apply to Language**, **Discard**), and provide a 1-click **Undo Last AI Change** bar.

> **API Key Privacy:** When **"Remember key in this browser"** is unchecked (default), your API key is kept in `sessionStorage` only and is **never** written to `localStorage`. Checking it persists the key in `localStorage`; unchecking immediately removes it.

---

## Simple Mode vs Pro IDE Mode

Toggle between **Simple** and **Pro IDE** from the Top Bar, the bottom Status Bar, or with `Ctrl+Alt+P` (persisted in `localStorage`). Switching modes preserves all unsaved code, rules, AI history, and output state. On narrow/mobile screens (`<= 960px`), the studio defaults to the responsive **Build | Code | Output** tab layout while still exposing the Command Palette and themes.

**Pro IDE Workbench includes:**

- **Activity Bar (48px):**
  - **Explorer:** Virtual multi-file project workspace (`main.lbx`, `helpers.lbx`, `language.ir.json`, `tests.json`) with **New**, **Rename**, **Duplicate**, and **Delete** (`main.lbx` and `language.ir.json` are protected).
  - **Grammar:** Quick view/access to your active language rules and paradigm settings.
  - **Search:** Cross-file search & replace with case-sensitive and regex toggles and click-to-jump matches.
  - **Run & Debug:** Breakpoints list, live Variables (`__env`) watch inspector, **Continue (`F5`)**, **Step Forward (`F10`)**, **Step Back**, **Stop (`Shift+F5`)**, and step counter (`Step X / N`).
  - **Tests:** Test Explorer tree with per-test **Play**, expected vs actual diffs, and inline **+ Add Test**.
  - **AI:** Quick launcher for AI Architect.
  - **Settings (Gear):** Engine & Theme Settings (**Soft Dark**, **VS Dark+**, and **High-Contrast Light**).
- **Center Editor Group:**
  - Multi-tab bar including live editable **`language.ir.json`** (validates against `validateIR()` on input and syncs valid edits straight back to the Visual Grammar Studio, Cheat-Sheet, highlighter, and autocomplete).
  - **Split Editor Right (`Ctrl+\`)** for side-by-side editing/preview of `language.ir.json` or `Generated JS`.
  - **Dynamic IR-Driven Syntax Highlighter:** Zero-dependency overlay highlighting custom keywords (`#6ea8fe`), operators (`#c084fc`), strings (`#4ade80`), numbers (`#fbbf24`), comments (`#64748b`), declared variables (`#67e8f9`), and unrecognized lines.
  - **IntelliSense (`Ctrl+Space` or on typing):** Suggests active rule templates, custom operators, and declared variables.
  - **Find & Replace Bar (`Ctrl+F` / `Ctrl+H`)**, clickable gutter breakpoints, and toggleable **Canvas Minimap**.
- **Bottom Workbench Panel (`Ctrl+J`):**
  - **Problems** (live count of syntax/schema issues; click to jump to line)
  - **Output / Preview**
  - **Tokens & AST** (table showing each line's matched rule, action, and extracted `{slot}` JSON)
  - **Generated JS** (line-mapped transpiled output)
  - **Interactive REPL** (evaluate single lines in your custom language against live `__env` state)
- **Time-Travel Debugging:** In Debug mode, the compiler instruments `__trace(line)` checkpoints capturing up to `2,000` deterministic trace frames (`{ step, line, envSnapshot, outputLen, canvasLen }`), enabling forward **and backward** stepping everywhere — including GitHub Pages, local HTTP servers, desktop, and Android (no `SharedArrayBuffer` / COOP headers required).
- **Command Palette (`Ctrl+Shift+P` / `F1`):** Fuzzy-searchable modal to switch mode, theme, or preset; run code, debug, or tests; toggle split editor, minimap, or bottom panel; create files; open AI Architect or Engine Settings; and export `.lbx` / `.html`.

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
| `F5` | Debug Continue |
| `F10` | Debug Step Forward |
| `Shift+F5` | Stop Debugger |
| `Tab` | Insert 2 spaces in code editor |
| `Esc` | Close active dialog, palette, drawer, or panel |

---

## Saving, Exporting & Sharing

- **Automatic Local Persistence:** Every edit to language name, rules, operators, syntax settings, code, active mode, theme, and virtual files saves automatically to `localStorage` (300ms debounce) with a subtle **Saved locally** indicator.
- **Export Language (`.lbx` / `.langpack.json`):** Downloads your full IR v2.0.0 definition, sample program, and tests. On desktop (Tauri), `.lbx` files are associated with **langbuildX** so double-clicking a `.lbx` file opens it directly.
- **Import Language (`.lbx` / `.langpack.json`):** Use the **Save/Export** menu or drag and drop a file onto the workspace. Malformed files show clear validation errors; legacy IR v1.0.0 packs auto-migrate transparently to v2.0.0.
- **Download Runnable App (`.html`):** Exports a single, self-contained offline HTML file bundling **only** the minimal lightweight runtime(s) needed by your language (Canvas, Story, Data/SVG Chart, WebAudio, or Event Simulator) plus a **Run Again** button.
- **Reset Demo:** Available inside the **Save/Export** menu with a confirmation dialog to restore defaults cleanly.

---

## IR v2.0.0 Schema Overview

```json
{
  "meta": {
    "name": "English-Like",
    "author": "langbuildX",
    "version": "2.0.0",
    "paradigm": "procedural",
    "caseSensitive": false,
    "commentPrefix": "#",
    "blockStyle": "indent",
    "endKeyword": "end",
    "syntax": {
      "blockStyle": "indent",
      "endKeyword": "end",
      "statementSeparator": "newline",
      "openBlockToken": "{",
      "closeBlockToken": "}",
      "stringQuotes": "\""
    }
  },
  "capabilities": ["logic", "canvas"],
  "operators": {
    "+": "plus",
    "-": "minus",
    "*": "times",
    "/": "divided by",
    "==": "equals",
    "!=": "is not",
    ">": "greater than",
    "<": "less than",
    "and": "and",
    "or": "or"
  },
  "rules": [
    {
      "id": "say",
      "action": "PRINT",
      "pattern": "say {expr}",
      "description": "Show a message or value in Output",
      "example": "say \"Hello world!\""
    }
  ],
  "tests": [
    {
      "name": "Prints greeting",
      "code": "say \"Hello!\"",
      "expectedOutput": ["Hello!"]
    }
  ]
}
```

- **Supported paradigms:** `procedural`, `story`, `pipeline`, `music`, `rules`, `custom`
- **Supported capabilities:** `logic`, `canvas`, `story`, `data`, `music`, `rules`
- **Supported block styles:** `indent`, `end_keyword`, `braces`, `section_headers`
- **Supported statement separators:** `newline`, `semicolon`, `arrow`
- **Automatic v1 → v2 migration:** `migrateIR()` upgrades v1.0.0 packs transparently inside `validateIR()`, `parseLangpack()`, `loadWorkspaceState()`, and `exportLangpack()`.

---

## Architecture

```mermaid
flowchart LR
  UI["UI Shell<br/>Simple Mode & Pro IDE"] --> STATE["state.js + vfs.js<br/>Store, Undo & Virtual Files"]
  STATE --> IR["ir-schema.js<br/>IR v2.0.0 + migrateIR()"]
  IR --> COMP["compiler.js<br/>Dynamic Pattern Compiler<br/>AST + __env + __trace"]
  COMP --> WORKER["sandbox-worker.js<br/>Isolated Web Worker<br/>10k Step Guard & Timeout"]
  WORKER --> RT["src/runtimes/<br/>canvas · story · data<br/>audio · rules"]
  AI["ai-router.js<br/>Auto-AI · Local · Custom"] --> AGENT["ai-builtin.js / ai-agent.js<br/>Validate → Test → Repair"]
  AGENT --> IR
  STATE --> STORE["storage.js<br/>.lbx · .langpack.json · .html"]
  STORE --> PLAT["platform.js<br/>Web / Tauri v2 Bridge"]
  AI --> PLAT
```

---

## Project Structure

```text
langbuildX/
├── index.html                    # App shell, welcome launcher, dialogs & drawers
├── styles.css                    # Soft Dark, VS Dark+, and High-Contrast Light themes
├── .nojekyll                     # Direct static serving on GitHub Pages
├── src/
│   ├── app.js                    # Slim boot controller (< 250 lines)
│   ├── state.js                  # Central pub/sub store, undo stack & notifications
│   ├── vfs.js                    # Multi-file virtual project workspace & search/replace
│   ├── ir-schema.js              # IR v2.0.0 schema, validator, migrator & 7 presets
│   ├── compiler.js               # Dynamic Unicode compiler, AST, __env & REPL helper
│   ├── sandbox.js                # Async Web Worker runner + sync Node CLI fallback
│   ├── sandbox-worker.js         # Isolated Web Worker execution environment
│   ├── storage.js                # Auto-save, .lbx/.langpack.json & runtime-selective .html export
│   ├── platform.js               # Unified Web / Tauri Desktop / Tauri Android bridge
│   ├── ai-builtin.js             # Offline Language Synthesizer & Smart Auto-Fix
│   ├── ai-connector.js           # OpenAI-compatible HTTP client & local command builder
│   ├── ai-agent.js               # Propose → validate → test → auto-repair agent loop
│   ├── ai-router.js              # 3-tier brain router & silent local server discovery
│   ├── runtimes/
│   │   ├── canvas-runtime.js     # 2D Canvas renderer (shapes + text)
│   │   ├── story-runtime.js      # Branching interactive story player
│   │   ├── data-runtime.js       # Sortable HTML tables, inline SVG charts & aggregates
│   │   ├── audio-runtime.js      # Offline WebAudio synthesizer & beat visualizer
│   │   └── rules-runtime.js      # Reactive event/state simulator
│   └── ui/
│       ├── rules-panel.js        # Capabilities, Quick Style Bar, Rule Cards & Cheat-Sheet
│       ├── editor-panel.js       # Code editor, line numbers, highlights & Auto-Tests strip
│       ├── output-panel.js       # Adaptive Result pane & JS-macro trust banner
│       ├── engine-drawer.js      # Active Brain Selector & Engine Settings drawer
│       ├── ai-panel.js           # AI Architect chat, step tracker, diff preview & undo bar
│       ├── pro-ide.js            # VS Code-level Pro IDE shell & time-travel debugger
│       ├── highlighter.js        # Dynamic IR syntax highlighter, IntelliSense & minimap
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

- **Dedicated Web Worker Isolation:** User programs execute inside `src/sandbox-worker.js` with zero access to the main DOM, `window`, or `window.__TAURI_INTERNALS__`. Worker globals (`self`, `globalThis`, `fetch`, `XMLHttpRequest`, `importScripts`, `WebSocket`, `indexedDB`, `navigator`, `location`, `Function`, `postMessage`) are explicitly shadowed without placing `eval` in strict-mode parameter lists.
- **Double Loop Protection:** Every loop injects `__step(line)` enforcing `MAX_STEPS = 10,000`, backed by a hard `worker.terminate()` timeout (`3,000ms` default) to catch non-loop hangs.
- **JS Macro Trust Gate:** Importing a `.lbx` or `.langpack.json` containing any `MACRO` rule with `expandMode: "js"` displays an inline trust confirmation banner and blocks execution until you click **Trust & Enable** or **Strip JS Macros**.
- **Strict Native CSP & Managed Sidecar:** `src-tauri/tauri.conf.json` enforces a strict Content Security Policy (allowing `'self'`, `blob:`, `data:`, and `worker-src 'self' blob:`). `AiRuntimeManager` whitelists only safe flags (`-m`, `-hf`, `--port`, `-c`, `-ngl`), rejects shell metacharacters, validates numeric bounds, and terminates tracked child processes on exit.
- **API Key Privacy:** Keys stay in `sessionStorage` unless **"Remember key in this browser"** is explicitly checked.
- **Safe Standalone Exports:** Exported `.html` files escape HTML entities and `</script` sequences, include `let __line = 1;` and `const __env = Object.create(null);`, and make zero external network requests.

---

## Troubleshooting & FAQ

- **Why do I see `ERR_CONNECTION_REFUSED` for ports `8080`, `11434`, or `1234` in the browser console?**
  On startup, the non-blocking local server discovery checks those three default localhost ports to detect if you already have `llama-server`, `Ollama`, or `LM Studio` running. Browsers log connection refusals for closed localhost ports; this is harmless and does not affect offline **Built-In Auto-AI**.
- **CORS error connecting to local Ollama from the browser?**
  Start Ollama with `OLLAMA_ORIGINS=* ollama serve` (or use the native Tauri desktop app, which bypasses browser CORS via `tauri-plugin-http`).
- **BeatLang shows the beat visualizer animating, but no sound?**
  Browsers require a user gesture to unlock `AudioContext`. Click the **Play** button inside the **Audio Player** tab and check your system mute/volume settings.
- **Why does opening `index.html` directly via `file://` fail?**
  Browsers restrict ES2022 module imports and Web Workers on `file://`. Use the hosted [GitHub Pages site](https://alexon-v8.github.io/langbuildX/), run `python3 -m http.server 8000`, or use the native desktop app.
- **Where is my work saved?**
  Everything saves automatically to your browser's `localStorage` under `langbuildx_*` keys. Use **Save/Export → Export Language (.lbx / .langpack.json)** for portable backups.
