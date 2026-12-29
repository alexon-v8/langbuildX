---
name: ide-integrator
description: Generate a valid language.manifest.json (schemaVersion 2.0) so LangBuildX's Language Guide, syntax highlighter, and IntelliSense adapt automatically.
---

# IDE Integrator

Create `language.manifest.json` so the entire LangBuildX IDE — Simple Mode Language Guide, dynamic syntax highlighter, `Ctrl+Space` IntelliSense, file explorer, and interactive run controls — adapts automatically with zero hardcoded UI changes.

## Required Schema (`schemaVersion: "2.0"`)

```json
{
  "schemaVersion": "2.0",
  "name": "MyLang",
  "domain": "genetics",
  "description": "Concise one-line description of what this language models and computes.",
  "fileExt": "mlg",
  "entryFile": "main.mlg",
  "interactive": false,
  "syntax": {
    "commentPrefix": "//",
    "keywords": ["let", "if", "else", "repeat", "fn", "return"],
    "types": ["DNA", "RNA", "Protein"],
    "builtins": ["transcribe", "translate", "cross", "show"],
    "operators": ["=", "==", "!=", "<", ">", "<=", ">=", "+", "-", "*", "/"],
    "stringDelimiters": ["\"", "'"]
  },
  "snippets": [
    {
      "title": "Define a sequence",
      "pattern": "dna <name> = \"ATGCGTA\"",
      "insertText": "dna seq = \"ATGCGTA\"\n",
      "description": "Declares a validated DNA sequence variable."
    }
  ],
  "docsMarkdown": "# MyLang Guide\n\nWrite concise, copy-pasteable examples for every core construct."
}
```

## Field-by-Field Requirements

- **`schemaVersion`**: must be the exact string `"2.0"`.
- **`name`**: short human-readable language name.
- **`domain`**: concise lowercase domain label (e.g., `"chemistry"`, `"games"`, `"logic"`).
- **`description`**: clear 1-sentence summary shown in the IDE header/guide.
- **`fileExt`**: alphanumeric extension without a leading dot (`^[a-z0-9][a-z0-9_-]{0,15}$`).
- **`entryFile`**: safe relative path ending in `.<fileExt>` (e.g., `"main.hlx"`). Always write the matching starter file in the bundle!
- **`interactive`**: `true` only if the language registers `host.onTick` or `host.onAction` (`controls` view).
- **`syntax`**:
  - `commentPrefix`: exact prefix implemented by `lang/compiler.js` (e.g., `"//"`, `"#"`, `"--"`).
  - `keywords`, `types`, `builtins`, `operators`, `stringDelimiters`: keep 100% synchronized with the real lexer and runtime — every listed token must actually work.
- **`snippets`**: 4–8 high-signal entries powering both Simple Mode quick-insert cards and `Ctrl+Space` IntelliSense. Every `insertText` must compile and run cleanly.
- **`docsMarkdown`**: crisp, accurate Markdown reference with syntax summary and 2–3 short runnable examples.

## Consistency Checklist

1. Every keyword/builtin in `syntax` exists in `lang/compiler.js` and/or `lang/runtime.js`.
2. Every snippet compiles with `ok: true` and matches `commentPrefix` and `stringDelimiters`.
3. `entryFile` exists in the bundle and showcases the language's signature output (`print`, `view`, `canvas`, or `audio`).
4. Valid JSON only — no trailing commas or comments.
