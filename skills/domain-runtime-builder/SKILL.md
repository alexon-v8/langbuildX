---
name: domain-runtime-builder
description: Build first-principles domain standard libraries in lang/runtime.js using only the 4 generic LangBuildX Host Primitives.
---

# Domain Runtime Builder

Implement a clean, self-contained domain standard library in `lang/runtime.js` that maps language constructs to real computation and the 4 generic Host Primitives.

## Required Module Contract

`lang/runtime.js` **must** export `createRuntime(host)` returning an object of domain functions and helpers bound to `rt` (and `runtime`) inside compiled code:

```js
export function createRuntime(host) {
  return {
    // Domain functions called by emitted JS via rt.<fn>(...)
    // Validate inputs clearly and throw descriptive Error messages on invalid usage.
  };
}
```

Do not use `import` statements, DOM APIs, `window`, `document`, `fetch`, or external packages.

## The 4 Generic Host Primitives

Use **only** these primitives on `host`:

### 1. Console Output & Structured Logs
- `host.print(...args)` — appends formatted text output to the program output stream.
- `host.log(level, msg)` — emits structured logs (`"info"`, `"warn"`, `"error"`, `"debug"`).

### 2. 2D Canvas + 60fps Frame Loop
- `host.canvas.clear()`
- `host.canvas.rect(x, y, w, h, color?)`
- `host.canvas.circle(x, y, r, color?)`
- `host.canvas.line(x1, y1, x2, y2, color?)`
- `host.canvas.poly(points, color?)` — `points` is `[[x, y], ...]` or `[{ x, y }, ...]`
- `host.canvas.text(x, y, str, color?, size?)`
- `host.canvas.setStyle(opts)` — e.g., `{ fill, stroke, lineWidth, font }`
- `host.onTick((dt, input) => { ... })` — registers a frame callback for interactive/animated languages (`dt` in seconds, `input` carries keyboard/pointer state). Always call `host.canvas.clear()` at the start of a tick redraw.

### 3. Synthesized Audio
- `host.audio.tone(freq = 440, durationMs = 200, wave = "sine", gain = 0.25)` — `wave`: `"sine" | "square" | "triangle" | "sawtooth"`
- `host.audio.noise(durationMs = 100, gain = 0.2)`
- `host.audio.sequence(events)` — array of JSON-safe event objects (notes/rests/timings)

### 4. Declarative Views + Action Callbacks
Emit rich, safe UI widgets via `host.view(descriptor)`:
- **`cards`**: `{ type: "cards", title?, items: [{ label, value, sub?, tone? }] }`
- **`table`**: `{ type: "table", title?, columns: ["ColA", "ColB"], rows: [[a, b], ...] }`
- **`track`**: `{ type: "track", title?, steps: [{ label, active?, tone? }] }` (sequencers, timelines, pipelines)
- **`grid`**: `{ type: "grid", title?, rows: [[cell, ...], ...], labels? }` (Punnett squares, truth tables, matrices, cellular automata)
- **`svg`**: `{ type: "svg", title?, width?, height?, elements: [{ tag, attrs }] }`
  - **Strict allowlist enforced by host sanitizer!**
  - Allowed tags: `rect`, `circle`, `line`, `path`, `text`, `polygon`.
  - Allowed attrs: `x`, `y`, `x1`, `y1`, `x2`, `y2`, `width`, `height`, `rx`, `ry`, `cx`, `cy`, `r`, `d`, `points`, `fill`, `fill-opacity`, `stroke`, `stroke-width`, `stroke-opacity`, `stroke-dasharray`, `stroke-linecap`, `stroke-linejoin`, `opacity`, `transform`, `text-anchor`, `dominant-baseline`, `font-size`, `font-family`, `font-weight`, `dx`, `dy`, `id`.
  - **Forbidden:** never emit `on*` event attributes, `javascript:`/`vbscript:`/`data:text/html` URIs, or inline `style` attributes.
- **`controls`**: `{ type: "controls", title?, items: [{ id, label }] }`
  - Clicking a control button invokes the callback registered with `host.onAction((actionId) => { ... })`.

## Engineering Standards

1. **Real domain math/logic** — compute authentic results (e.g., actual codon translation, balanced stoichiometry, exact truth tables, collision physics), never canned strings.
2. **Respect sanitizer caps** — keep cards ≤ 100, table rows ≤ 500, columns ≤ 50, grid ≤ 64×64, SVG elements ≤ 500, controls ≤ 40.
3. **Always return JSON-safe descriptors** — avoid circular refs, functions, or DOM nodes inside `host.view(...)` and `host.audio.sequence(...)`.
4. **Defensive errors** — throw clear `Error` messages with domain context when given wrong types, unknown symbols, or out-of-range values.
5. **Interactive state** — keep mutable simulation state in closures inside `createRuntime(host)` so `onTick` and `onAction` stay clean and restart safely on every run.
