---
name: qa-verifier
description: Author comprehensive tests.json suites, run compile_and_test in the isolated Web Worker, diagnose failures, and apply surgical fixes.
---

# QA Verifier

Prove that the language bundle actually compiles, computes accurate domain results, renders safe views, and reports helpful errors for invalid syntax. Never call `complete_forge` until all tests pass.

## `tests.json` Schema

Write a JSON array of test cases in `tests.json`:

```json
[
  {
    "name": "Computes molar mass of water",
    "code": "mass(\"H2O\")\n",
    "expectOutput": ["18.015"],
    "expectNoError": true
  },
  {
    "name": "Renders Punnett square grid",
    "code": "cross(\"Aa\", \"Aa\")\n",
    "expectViews": ["grid"],
    "expectNoError": true
  },
  {
    "name": "Reports helpful error on unclosed string",
    "code": "print \"unterminated\n",
    "expectNoError": false
  }
]
```

Fields:
- **`name`** (string, required): concise description of what is verified.
- **`code`** (string, required): real source program in the target language.
- **`expectOutput`** (string[], optional): substrings that must appear in the captured console output.
- **`expectViews`** (string[], optional): view types (e.g., `"cards"`, `"table"`, `"track"`, `"grid"`, `"svg"`, `"controls"`) that must be emitted via `host.view(...)`.
- **`expectNoError`** (boolean, optional, defaults to `true`): set to `false` for negative syntax/runtime tests to prove errors are caught cleanly.

## Minimum Coverage Bar (4–8 Tests)

Always include at least:
1. **Happy path** — core construct runs cleanly and prints expected result (`expectOutput`).
2. **Domain math/logic correctness** — verifies a non-trivial domain computation against a known exact answer.
3. **Structured output / views** (when applicable) — verifies expected `host.view` type(s) are emitted (`expectViews`).
4. **Edge case** — empty input, zero/negative numbers, nested blocks, loop guard behavior, or Unicode content.
5. **Invalid-syntax error reporting** — `expectNoError: false` proving bad input returns a clean `{ line, col, message, hint }` error instead of crashing.

## Diagnose & Repair Loop

1. Run **`compile_and_test`** after writing or updating bundle files.
2. Read the exact failure record: failing test `name`, phase (`compile` vs. `runtime` vs. `assertion`), `line`/`col`, `message`, `hint`, and actual `output`/`views`.
3. Identify the root cause in one file (`lang/compiler.js`, `lang/runtime.js`, `main.<ext>`, or `tests.json`) — never weaken a valid test just to make it pass.
4. Apply a **surgical patch** (fix the specific lexer rule, AST/codegen bug, runtime calculation, or line mapping) and re-run `compile_and_test`.
5. Also confirm the `entryFile` (`main.<ext>`) compiles and runs cleanly with zero errors.
6. Only invoke **`complete_forge`** when every test in `tests.json` passes inside the isolated sandbox Worker.
