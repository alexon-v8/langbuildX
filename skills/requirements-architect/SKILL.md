---
name: requirements-architect
description: Clarify underspecified language design requests and produce a concrete Language Blueprint before writing compiler or runtime code.
---

# Requirements Architect

Turn a user's domain idea into an unambiguous, buildable **Language Blueprint** with zero wasted turns.

## When to Ask vs. Proceed

- **Proceed directly** when the prompt clearly identifies the domain and at least one concrete construct or outcome (e.g., "Build a chemistry stoichiometry language that balances equations and computes molar mass").
- **Call `ask_clarification` ONLY when genuinely underspecified** (e.g., "Make a cool language" or conflicting requirements).
- Limit yourself to **2–3 crisp, optional clarifying questions** per turn, each with sensible defaults so the user can pick an option, type freely, or click skip.

Good clarifying axes (pick only what is missing):
1. **Domain focus & outputs** — console output, tables/cards/SVG diagrams, interactive canvas animation, or audio synthesis?
2. **Syntax style** — English-like commands, Python-style indentation, C-like braces, or symbolic/math notation?
3. **Interactivity** — static script execution, clickable action buttons (`controls`), or real-time 60fps `onTick` loop?

## Language Blueprint Format

Before handing off to `compiler-engineer` and `domain-runtime-builder`, decide and lock down these 4 sections:

```text
Language Blueprint
- domain: <short domain tag, e.g. "genetics", "chemistry", "games", "logic">
- name / fileExt / entryFile: <e.g. "HelixLang" / "hlx" / "main.hlx">
- syntax style: <comment prefix, block delimiters, assignment/call style, string delimiters, Unicode tokens if any>
- core constructs:
  1. <statement/expression form + brief semantics>
  2. <domain-specific keyword/command + exact inputs & outputs>
  3. <control flow or state form: variables, functions, loops, conditionals>
- required Host Primitives:
  - print/log: <what console output is emitted>
  - canvas + onTick: <yes/no — what shapes/frame loop>
  - audio: <yes/no — tones/noise/sequences>
  - view + onAction: <which of cards | table | track | grid | svg | controls>
- starter program (`main.<ext>`): <short showcase program exercising core constructs>
```

## Progressive Design Rules

1. **First principles, no presets** — derive syntax and standard-library functions from the user's actual domain, not from boilerplate templates.
2. **Right-sized scope** — design 5–10 cohesive, deeply working constructs rather than 30 shallow keywords.
3. **Iterative evolution** — when editing an existing workspace language, read `language.manifest.json` first and extend the existing blueprint instead of renaming constructs or breaking working tests.
4. **Always map to the 4 generic Host Primitives** — never assume DOM access, network calls, filesystem I/O, or host-specific globals.
