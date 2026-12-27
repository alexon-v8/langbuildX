# langbuildX

A zero-dependency, offline-first browser studio where anyone can invent their own programming language (including native-language Unicode keywords like Hindi, Bengali, or Spanish) and run real programs immediately.

## Phase 1 Highlights
- **Zero-CDN Vanilla Stack:** HTML5, CSS3, ES2022 modules (`type="module"`), system UI & monospace fonts, inline SVG icons.
- **3 Starter Presets:**
  - **English-Like** (`blockStyle: "indent"`) — readable sentences with custom word operators (`plus`, `minus`, `greater than`, `and`, `or`).
  - **Hinglish** (`blockStyle: "end_keyword"`, `endKeyword: "bas"`) — Hindi/English phrasing demonstrating explicit block endings.
  - **Mini Game-Script** (`blockStyle: "indent"`) — draws shapes onto the built-in `320×240` 2D Canvas.
- **Dynamic Unicode-Safe Compiler (`src/compiler.js`):** Compiles strictly from the active IR JSON, preserves string literals, uses Unicode boundary lookarounds (`u` flag) for operator replacement, maps generated JS lines back to source lines, and injects `__step(line)` into every loop.
- **Sandboxed Execution Runner (`src/sandbox.js`):** Executes compiled JS inside a strict-mode scoped `Function` exposing only `__print`, `__step`, `__canvas`, and `Math` (shadowing browser globals without putting `eval` in the parameter list). Halts safely at **10,000 steps** citing the exact line number.
- **Runnable Auto-Tests:** Built-in inspector strip with **Generated JS**, **Language JSON**, and runnable **Auto-Tests**.

## Run & Build Targets

### Web (Zero-Dependency / GitHub Pages)
Serve the folder from any local static HTTP server (no build step required):

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000` in your browser.

### Desktop (Windows `.exe`/`.msi`, macOS, Linux)
Powered by **Tauri v2** (`src-tauri/`):

```bash
cargo tauri dev
cargo tauri build
```

### Android (`.apk`)
Build and run natively on Android with the same codebase:

```bash
cargo tauri android init
cargo tauri android dev
cargo tauri android build --apk
```

## Phase 5 Architecture
- **Platform Bridge (`src/platform.js`):** Zero-dependency ES2022 abstraction detecting `web`, `desktop`, or `android` (`window.__TAURI_INTERNALS__`). Routes file save/open dialogs (`saveFile` / `openFile`) and AI requests (`aiFetch`) to native Tauri commands when packaged, with automatic browser Blob/`<input type="file">`/`fetch` fallbacks on the web.
- **Tauri v2 Packaging (`src-tauri/`):** Wraps the exact same web root (`frontendDist: "../"`) with native file dialogs, direct HTTP AI requests (no browser CORS limits), `#[cfg(desktop)]` gating for shell/local-server launches (`tauri-plugin-shell` / `launch_llama_server`), and `.langpack.json` file associations.
- **Mobile & Safe-Area Ready:** `viewport-fit=cover` and `env(safe-area-inset-*)` padding keep the top bar, **Build | Code | Output** tabs, and dialogs clear of Android status/navigation bars.

## Project Structure
- `index.html` — App shell, welcome modal, Engine Settings drawer, responsive layout
- `styles.css` — Soft dark studio design system with safe-area inset support
- `src/ir-schema.js` — IR schema, validator, and 3 starter presets + blank starter
- `src/compiler.js` — Dynamic pattern-based lexer/parser & JS transpiler
- `src/sandbox.js` — Sandboxed runner with 10,000-step infinite-loop guard & canvas renderer
- `src/storage.js` — Local auto-save, `.langpack.json` export/import, and standalone `.html` export
- `src/platform.js` — Unified web / Tauri desktop / Tauri Android bridge
- `src/ai-connector.js` — Universal OpenAI-compatible AI engine connector
- `src/ai-agent.js` — AI Architect draft/validate/test/repair loop
- `src/app.js` — UI boot controller
- `src-tauri/` — Tauri v2 desktop & Android wrapper, capabilities, icons, and Rust commands
