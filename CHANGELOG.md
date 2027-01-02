# Changelog

All notable changes to **langbuildX** will be documented in this file.

## [v0.1.0-beta] - 2027-01-02

First public **Web Beta** release on GitHub Pages, with **Preview** Desktop/Android native packaging via Tauri v2.

### Added
- **Blank-slate dynamic `.lbx` language host:** Zero hardcoded languages, fixed IR opcodes, or presets. Every language is a self-contained bundle (`language.manifest.json`, `lang/compiler.js`, `lang/runtime.js`, `tests.json`) plus user source files.
- **Isolated Web Worker sandbox & 4 generic Host Primitives:** Line-anchored, string/comment/template-safe export stripper inside a shadowed strict-mode factory (zero DOM/`window`/`__TAURI_INTERNALS__` access) with per-run and per-tick `MAX_STEPS` guards and hard timeout kill:
  - `host.print` / `host.log` console stream
  - `host.canvas` 2D drawing + optional 60fps `host.onTick(dt, input)` keyboard/pointer loop
  - `host.audio` offline WebAudio synthesizer (`tone`, `noise`, `sequence`)
  - `host.view()` strictly sanitized declarative UI blocks (`cards`, `table`, `track`, `grid`, allowlisted `svg`, and interactive `controls` calling `host.onAction`)
- **Dual-mode AI backbone & automatic failover:**
  - Online **Puter.js** (lazy-loaded on click or verified prior session, lightweight default `google/gemini-3.8-flash`, normalized chat & tool calling)
  - 1-click **OpenRouter Free (`openrouter/free`)** OAuth PKCE backup + optional Groq / Cerebras / Google AI Studio / custom OpenAI-compatible endpoints
  - **Experimental Offline Gemma 4 E2B / E4B** (`@litert-lm/core` WebGPU + streaming `file.stream()` OPFS import + Tauri managed `litert-lm` / `llama-server`)
  - Typed error classifier (`billing_exhausted`, `rate_limited`, `auth_expired`, `offline_network`, `provider_error`), in-memory circuit breaker, and mid-forge handoff preserving staged VFS files
- **Skill-driven Language Forge Agent (`src/forge-agent.js` & `skills/`):** Five progressive-disclosure `SKILL.md` modules, staging VFS isolation, interactive clarification cards, real Worker `compile_and_test` gating, up to 4 self-repair turns, **Multi-File Diff & Apply**, 1-click **Undo**, and optional local Python Antigravity SDK / Node `@google/adk` SSE bridge scripts (`scripts/`).
- **Simple Mode ↔ VS Code Pro IDE dual workspace:** Dynamic manifest-driven Language Guide, syntax highlighter, `Ctrl+Space` IntelliSense, VFS Explorer, Split Editor, Canvas Minimap, Command Palette, **Tokens & AST**, **Interactive REPL**, 3 themes (`Soft Dark`, `VS Dark+`, `High-Contrast Light`), `.lbx` trust banner, and standalone offline `.html` exporter.
- **Native Tauri v2 packaging (`src-tauri/`):** Bundles root web assets including `skills/`, strict CSP (`'wasm-unsafe-eval'`, Puter.js origins, `object-src 'none'`), `.lbx` file associations, managed `HttpState` + cancellation, desktop-only `start_oauth_loopback()`, and `AiRuntimeManager` process supervision.
- **Open-source release automation:** MIT `LICENSE`, CI verification + GitHub Pages deploy workflow (`.github/workflows/ci-and-pages.yml`), and multi-platform Preview release workflow (`.github/workflows/release-preview.yml`).
