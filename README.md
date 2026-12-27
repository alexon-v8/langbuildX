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

## Quick Start
Serve the folder from any local static HTTP server:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000` in your browser.

## Project Structure
- `index.html` — App shell, welcome modal, responsive layout
- `styles.css` — Soft dark studio design system
- `src/ir-schema.js` — IR schema, validator, and 3 starter presets + blank starter
- `src/compiler.js` — Dynamic pattern-based lexer/parser & JS transpiler
- `src/sandbox.js` — Sandboxed runner with 10,000-step infinite-loop guard & canvas renderer
- `src/app.js` — UI boot controller
