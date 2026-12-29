---
name: compiler-engineer
description: Build real lexers, parsers, ASTs, source line maps, and isolated JavaScript codegen in lang/compiler.js for custom domain languages.
---

# Compiler Engineer

Implement a real, zero-dependency compiler from scratch in `lang/compiler.js` that turns domain source code into safe, line-mapped JavaScript for the LangBuildX Web Worker sandbox.

## Required Module Contract

`lang/compiler.js` **must** export `compile(source, options)`:

```js
export function compile(source, options = {}) {
  // 1. Lex source -> tokens (with line, col)
  // 2. Parse tokens -> AST (recursive-descent, Pratt, or PEG)
  // 3. Emit JS code with __line updates and __step(line) loop guards
  return {
    ok: true,          // boolean: false on lex/parse/codegen error
    code: "",          // emitted JS string (empty string when ok === false)
    tokens: [],        // [{ type, value, line, col }]
    ast: null,         // structured AST root node (e.g. { type: "Program", body: [] })
    lineMap: [],       // array mapping emitted lines/entries back to source lines
    error: null,       // null when ok, or { line, col, message, hint }
  };
}
```

When failing, return `{ ok: false, code: "", tokens, ast: null, lineMap: [], error: { line, col, message, hint } }` — never crash with an unhandled exception when invalid user syntax is passed.

## Lexer & Parser Requirements

- **Real tokenization & parsing** — use a proper lexer + recursive-descent, Pratt (operator-precedence), or PEG parser. Do not fake compilation with fragile whole-line regex replacement.
- **Unicode support** — preserve full UTF-8/Unicode inside strings, comments, identifiers (where appropriate, e.g., `[\p{L}_][\p{L}\p{N}_]*` with `/u`), and domain symbols (`→`, `α`, `β`, `λ`, `×`, `≥`, `≤`, `≠`).
- **Balanced delimiters & strings** — track `(`, `)`, `[`, `]`, `{`, `}`, and string quotes (`"`, `'`, backticks if supported). Report the exact opening line/column when unclosed.
- **Helpful syntax error hints** — every error must include:
  - `line` and `col` (1-indexed)
  - `message`: what went wrong and what token was seen
  - `hint`: one actionable fix (e.g., `"Close the string with '\"' before the end of the line."` or `"Expected 'then' or '{' after condition."`)
- **Line map** — record `{ sourceLine, generatedLine }` entries (or `lineMap[genLine] = srcLine`) so the Pro IDE and debugger can correlate errors with editor lines.

## Sandbox Execution Environment

Emitted code runs inside an isolated Web Worker (`new Function(...)`) with `"use strict"` and **zero** browser/host globals:
- **Unavailable (shadowed as `undefined`):** `window`, `document`, `self`, `globalThis`, `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts`, `indexedDB`, `navigator`, `location`, `localStorage`, `sessionStorage`, `Function`, `postMessage`, `__TAURI_INTERNALS__`.
- **Available bindings injected into compiled code:**
  - `rt` — the object returned by `createRuntime(host)` from `lang/runtime.js`
  - `runtime` — alias for `rt` (same object)
  - `host` — raw host session (prefer calling `rt.*` helpers in generated code)
  - `__print(...args)` — writes formatted output to the console
  - `__step(line)` — execution step counter & loop guard (throws `StepLimitError` safely on infinite loops)
  - `__trace(line, label, env)` — optional trace hook
  - `__env` — sandbox variable store (use `__env` or scoped `let`/`const` safely)
  - `Math` — standard JS `Math`
- **Pre-declared wrapper variables:** `let __line = 1;` and `let __pipe = null;` already exist in the sandbox wrapper. Update `__line = <srcLine>;` before statements so runtime errors point to the exact source line.

## Mandatory Loop-Guard Injection

Inject `__step(<line>);` inside **every** loop body (`while`, `for`, `repeat`, `loop`, recursion entry) and at the start of key statements:

```js
// Example emitted code for a source loop starting at line 4
__line = 4;
while ((i < n)) {
  __step(4);
  __line = 5;
  __print(i);
  i = (i + 1);
}
```

## Module Authoring Hygiene

- Export functions cleanly with `export function compile(...)` (the worker strips top-level ES exports safely).
- Do not use `import` statements — `lang/compiler.js` must be self-contained.
- Keep helper functions local; emit deterministic, readable JavaScript that never uses `eval` or `new Function`.
