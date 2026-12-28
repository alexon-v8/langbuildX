/**
 * langbuildX — Intermediate Representation (IR) Schema v2, Migration, Validator & Starter Presets
 * Strictly zero-dependency ES2022 module.
 */

export const IR_VERSION = "2.0.0";

export const VALID_PARADIGMS = Object.freeze([
  "procedural",
  "story",
  "pipeline",
  "music",
  "rules",
  "custom",
]);

export const VALID_CAPABILITIES = Object.freeze([
  "logic",
  "canvas",
  "story",
  "data",
  "music",
  "rules",
]);

export const VALID_BLOCK_STYLES = Object.freeze([
  "indent",
  "end_keyword",
  "braces",
  "section_headers",
]);

export const VALID_SEPARATORS = Object.freeze([
  "newline",
  "semicolon",
  "arrow",
]);

export const VALID_ACTIONS = Object.freeze([
  // Existing v1 actions (11)
  "PRINT",
  "SET_VAR",
  "IF",
  "ELSE",
  "REPEAT_N",
  "WHILE",
  "DRAW_CIRCLE",
  "DRAW_RECT",
  "DRAW_LINE",
  "CLEAR_CANVAS",
  "MACRO",
  // Logic v2
  "LIST_NEW",
  "LIST_PUSH",
  "FUNC_DEF",
  "FUNC_CALL",
  // Canvas v2
  "DRAW_TEXT",
  // Story v2
  "SCENE_DEF",
  "NARRATION",
  "CHOICE",
  "GOTO_SCENE",
  "SET_FLAG",
  "IF_FLAG",
  // Data v2
  "DATA_LOAD",
  "DATA_ADD_ROW",
  "DATA_FILTER",
  "DATA_SORT",
  "DATA_AGGREGATE",
  "RENDER_TABLE",
  "RENDER_BAR_CHART",
  // Music v2
  "SET_TEMPO",
  "PLAY_NOTE",
  "PLAY_CHORD",
  "PLAY_DRUM",
  "REST",
  "LOOP_PATTERN",
  // Rules v2
  "DEFINE_STATE",
  "ON_TRIGGER",
  "EMIT_EVENT",
  "TRANSITION_STATE",
  // User-defined custom action
  "CUSTOM_ACTION",
]);

export const VALID_OPERATORS = Object.freeze([
  "+",
  "-",
  "*",
  "/",
  "==",
  "!=",
  ">",
  "<",
  "and",
  "or",
]);

const ACTION_DOMAIN = Object.freeze({
  PRINT: "logic",
  SET_VAR: "logic",
  IF: "logic",
  ELSE: "logic",
  REPEAT_N: "logic",
  WHILE: "logic",
  MACRO: "logic",
  LIST_NEW: "logic",
  LIST_PUSH: "logic",
  FUNC_DEF: "logic",
  FUNC_CALL: "logic",
  CUSTOM_ACTION: "logic",
  DRAW_CIRCLE: "canvas",
  DRAW_RECT: "canvas",
  DRAW_LINE: "canvas",
  CLEAR_CANVAS: "canvas",
  DRAW_TEXT: "canvas",
  SCENE_DEF: "story",
  NARRATION: "story",
  CHOICE: "story",
  GOTO_SCENE: "story",
  SET_FLAG: "story",
  IF_FLAG: "story",
  DATA_LOAD: "data",
  DATA_ADD_ROW: "data",
  DATA_FILTER: "data",
  DATA_SORT: "data",
  DATA_AGGREGATE: "data",
  RENDER_TABLE: "data",
  RENDER_BAR_CHART: "data",
  SET_TEMPO: "music",
  PLAY_NOTE: "music",
  PLAY_CHORD: "music",
  PLAY_DRUM: "music",
  REST: "music",
  LOOP_PATTERN: "music",
  DEFINE_STATE: "rules",
  ON_TRIGGER: "rules",
  EMIT_EVENT: "rules",
  TRANSITION_STATE: "rules",
});

/**
 * Deep clone helper for IR objects (pure JSON-safe).
 */
export function cloneIR(ir) {
  return JSON.parse(JSON.stringify(ir));
}

function inferCapabilities(rules) {
  const found = new Set();
  if (Array.isArray(rules)) {
    for (const rule of rules) {
      const domain = rule && ACTION_DOMAIN[rule.action];
      if (domain) found.add(domain);
    }
  }
  if (found.size === 0) return ["logic"];
  return VALID_CAPABILITIES.filter((cap) => found.has(cap));
}

function inferParadigm(rules) {
  if (!Array.isArray(rules) || rules.length === 0) return "procedural";
  const domains = new Set(rules.map((r) => r && ACTION_DOMAIN[r.action]).filter(Boolean));
  if (domains.has("story")) return "story";
  if (domains.has("data")) return "pipeline";
  if (domains.has("music")) return "music";
  if (domains.has("rules")) return "rules";
  return "procedural";
}

/**
 * Transparently upgrades any v1.0.0 (or partial) IR object to v2.0.0 without
 * losing existing rules, operators, tests, or metadata.
 * Always returns a fresh cloned object for plain-object inputs.
 */
export function migrateIR(ir) {
  if (!ir || typeof ir !== "object" || Array.isArray(ir)) {
    return ir;
  }

  const next = cloneIR(ir);
  const meta = next.meta && typeof next.meta === "object" && !Array.isArray(next.meta)
    ? next.meta
    : {};
  next.meta = meta;

  meta.version = IR_VERSION;

  if (meta.paradigm === undefined) {
    meta.paradigm = inferParadigm(next.rules);
  }

  const existingSyntax = meta.syntax && typeof meta.syntax === "object" && !Array.isArray(meta.syntax)
    ? meta.syntax
    : {};

  const blockStyle = existingSyntax.blockStyle !== undefined
    ? existingSyntax.blockStyle
    : meta.blockStyle !== undefined
      ? meta.blockStyle
      : "indent";

  const endKeyword = existingSyntax.endKeyword !== undefined
    ? existingSyntax.endKeyword
    : meta.endKeyword !== undefined
      ? meta.endKeyword
      : "end";

  meta.syntax = {
    blockStyle,
    endKeyword,
    statementSeparator: existingSyntax.statementSeparator !== undefined
      ? existingSyntax.statementSeparator
      : "newline",
    openBlockToken: existingSyntax.openBlockToken !== undefined
      ? existingSyntax.openBlockToken
      : "{",
    closeBlockToken: existingSyntax.closeBlockToken !== undefined
      ? existingSyntax.closeBlockToken
      : "}",
    stringQuotes: existingSyntax.stringQuotes !== undefined
      ? existingSyntax.stringQuotes
      : '"',
  };

  // Keep legacy top-level block fields in sync with meta.syntax
  meta.blockStyle = meta.syntax.blockStyle;
  meta.endKeyword = meta.syntax.endKeyword;

  if (next.capabilities === undefined) {
    next.capabilities = inferCapabilities(next.rules);
  }

  return next;
}

/**
 * Validates an IR object (v1.0.0 or v2.0.0) and returns { valid: boolean, errors: string[] }.
 * Calls migrateIR() internally so v1.0.0 packs remain 100% valid.
 */
export function validateIR(ir) {
  const errors = [];
  if (!ir || typeof ir !== "object" || Array.isArray(ir)) {
    return { valid: false, errors: ["IR must be a plain object."] };
  }

  const migrated = migrateIR(ir);

  // meta
  if (!ir.meta || typeof ir.meta !== "object" || Array.isArray(ir.meta)) {
    errors.push("Missing required 'meta' object.");
  } else {
    if (typeof migrated.meta.name !== "string" || !migrated.meta.name.trim()) {
      errors.push("'meta.name' must be a non-empty string.");
    }
    if (ir.meta.version !== undefined && typeof ir.meta.version !== "string") {
      errors.push("'meta.version' must be a string.");
    }
    if (migrated.meta.caseSensitive !== undefined && typeof migrated.meta.caseSensitive !== "boolean") {
      errors.push("'meta.caseSensitive' must be a boolean.");
    }
    if (migrated.meta.commentPrefix !== undefined && typeof migrated.meta.commentPrefix !== "string") {
      errors.push("'meta.commentPrefix' must be a string.");
    }
    if (!VALID_PARADIGMS.includes(migrated.meta.paradigm)) {
      errors.push(`'meta.paradigm' must be one of: ${VALID_PARADIGMS.join(", ")}.`);
    }

    const syntax = migrated.meta.syntax;
    if (!syntax || typeof syntax !== "object" || Array.isArray(syntax)) {
      errors.push("'meta.syntax' must be an object.");
    } else {
      if (!VALID_BLOCK_STYLES.includes(syntax.blockStyle)) {
        errors.push(`'meta.syntax.blockStyle' must be one of: ${VALID_BLOCK_STYLES.join(", ")}.`);
      }
      if (
        syntax.blockStyle === "end_keyword" &&
        (typeof syntax.endKeyword !== "string" || !syntax.endKeyword.trim())
      ) {
        errors.push("'meta.syntax.endKeyword' must be a non-empty string when blockStyle is \"end_keyword\".");
      }
      if (!VALID_SEPARATORS.includes(syntax.statementSeparator)) {
        errors.push(`'meta.syntax.statementSeparator' must be one of: ${VALID_SEPARATORS.join(", ")}.`);
      }
      if (typeof syntax.openBlockToken !== "string" || !syntax.openBlockToken.trim()) {
        errors.push("'meta.syntax.openBlockToken' must be a non-empty string.");
      }
      if (typeof syntax.closeBlockToken !== "string" || !syntax.closeBlockToken.trim()) {
        errors.push("'meta.syntax.closeBlockToken' must be a non-empty string.");
      }
      if (typeof syntax.stringQuotes !== "string" || !syntax.stringQuotes.trim()) {
        errors.push("'meta.syntax.stringQuotes' must be a non-empty string.");
      }
    }
  }

  // capabilities
  if (!Array.isArray(migrated.capabilities)) {
    errors.push("'capabilities' must be an array.");
  } else {
    for (const cap of migrated.capabilities) {
      if (!VALID_CAPABILITIES.includes(cap)) {
        errors.push(`Invalid capability '${cap}'. Must be one of: ${VALID_CAPABILITIES.join(", ")}.`);
      }
    }
  }

  // operators
  if (!migrated.operators || typeof migrated.operators !== "object" || Array.isArray(migrated.operators)) {
    errors.push("Missing required 'operators' object.");
  } else {
    for (const [opKey, opVal] of Object.entries(migrated.operators)) {
      if (!VALID_OPERATORS.includes(opKey)) {
        errors.push(`Unknown operator key '${opKey}'.`);
      }
      if (typeof opVal !== "string" || !opVal.trim()) {
        errors.push(`Operator '${opKey}' must map to a non-empty string.`);
      }
    }
  }

  // rules
  if (!Array.isArray(migrated.rules)) {
    errors.push("'rules' must be an array.");
  } else {
    migrated.rules.forEach((rule, idx) => {
      if (!rule || typeof rule !== "object") {
        errors.push(`Rule at index ${idx} must be an object.`);
        return;
      }
      if (!VALID_ACTIONS.includes(rule.action)) {
        errors.push(`Rule #${idx + 1} has invalid action '${rule.action}'.`);
      }
      if (typeof rule.pattern !== "string" || !rule.pattern.trim()) {
        errors.push(`Rule #${idx + 1} ('${rule.action}') must have a non-empty 'pattern'.`);
      }
      if (rule.action === "MACRO" && (typeof rule.template !== "string" || !rule.template.trim())) {
        errors.push(`MACRO rule #${idx + 1} must provide a non-empty 'template'.`);
      }
    });
  }

  // tests
  if (migrated.tests !== undefined) {
    if (!Array.isArray(migrated.tests)) {
      errors.push("'tests' must be an array if provided.");
    } else {
      migrated.tests.forEach((test, idx) => {
        if (!test || typeof test !== "object") {
          errors.push(`Test at index ${idx} must be an object.`);
          return;
        }
        if (typeof test.name !== "string" || !test.name.trim()) {
          errors.push(`Test #${idx + 1} must have a non-empty 'name'.`);
        }
        if (typeof test.code !== "string") {
          errors.push(`Test #${idx + 1} must have string 'code'.`);
        }
        if (!Array.isArray(test.expectedOutput)) {
          errors.push(`Test #${idx + 1} must have array 'expectedOutput'.`);
        }
      });
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 7 Starter Presets (IR v2.0.0)
 * - English-Like (procedural, indent)
 * - Hinglish (procedural, end_keyword "bas")
 * - Mini Game-Script (procedural, indent + 2D Canvas)
 * - QuestScript (story, section_headers)
 * - FlowData (pipeline, arrow separator)
 * - BeatLang (music, indent)
 * - SmartHome Rules (rules, indent)
 */
export const PRESETS = {
  "english-like": {
    id: "english-like",
    label: "English-Like",
    tagline: "Plain sentences that read like everyday English",
    preview: [
      "set score to 10 plus 5",
      'say "Score is " plus score',
    ],
    ir: {
      meta: {
        name: "English-Like",
        author: "langbuildX",
        version: IR_VERSION,
        paradigm: "procedural",
        caseSensitive: false,
        commentPrefix: "#",
        blockStyle: "indent",
        endKeyword: "end",
        syntax: {
          blockStyle: "indent",
          endKeyword: "end",
          statementSeparator: "newline",
          openBlockToken: "{",
          closeBlockToken: "}",
          stringQuotes: '"',
        },
      },
      capabilities: ["logic", "canvas"],
      operators: {
        "+": "plus",
        "-": "minus",
        "*": "times",
        "/": "divided by",
        "==": "equals",
        "!=": "is not",
        ">": "greater than",
        "<": "less than",
        and: "and",
        or: "or",
      },
      rules: [
        {
          id: "say",
          action: "PRINT",
          pattern: "say {expr}",
          description: "Show a message or value in Output",
          example: 'say "Hello world!"',
        },
        {
          id: "set",
          action: "SET_VAR",
          pattern: "set {name} to {expr}",
          description: "Store a value in a variable",
          example: "set score to 10 plus 5",
        },
        {
          id: "if",
          action: "IF",
          pattern: "if {cond} then",
          description: "Run indented lines when a condition is true",
          example: "if score greater than 10 then",
        },
        {
          id: "else",
          action: "ELSE",
          pattern: "otherwise",
          description: "Run indented lines when the condition is false",
          example: "otherwise",
        },
        {
          id: "repeat",
          action: "REPEAT_N",
          pattern: "repeat {count} times",
          description: "Repeat indented lines a fixed number of times",
          example: "repeat 3 times",
        },
        {
          id: "while",
          action: "WHILE",
          pattern: "while {cond}",
          description: "Keep repeating indented lines while true",
          example: "while count less than 5",
        },
        {
          id: "clear",
          action: "CLEAR_CANVAS",
          pattern: "clear canvas",
          description: "Clear the 2D drawing canvas",
          example: "clear canvas",
        },
        {
          id: "circle",
          action: "DRAW_CIRCLE",
          pattern: "draw circle at {x}, {y} size {r} color {color}",
          description: "Draw a filled circle on the canvas",
          example: 'draw circle at 160, 120 size 24 color "#6ea8fe"',
        },
        {
          id: "rect",
          action: "DRAW_RECT",
          pattern: "draw box at {x}, {y} width {w} height {h} color {color}",
          description: "Draw a filled rectangle on the canvas",
          example: 'draw box at 40, 40 width 60 height 30 color "#4ade80"',
        },
        {
          id: "line",
          action: "DRAW_LINE",
          pattern: "draw line from {x1}, {y1} to {x2}, {y2} color {color}",
          description: "Draw a straight line on the canvas",
          example: 'draw line from 0, 0 to 100, 100 color "#fbbf24"',
        },
      ],
      starterCode: `# Welcome to English-Like!
set handle to "Builder"
set score to 10 plus 5
say "Hello, " plus handle plus "!"
say "Score is " plus score

if score greater than 12 and handle is not "Guest" then
  say "You unlocked a bonus star!"
otherwise
  say "Keep going!"

set count to 1
repeat 3 times
  say "Step " plus count
  set count to count plus 1`,
      tests: [
        {
          name: "Basic arithmetic & string preservation",
          code: `set score to 4 plus 6\nsay "4 plus 6 is " plus score`,
          expectedOutput: ["4 plus 6 is 10"],
        },
        {
          name: "Variable names containing 'or' and 'and' stay intact",
          code: `set score to 20\nset handle to "Ava"\nif score greater than 10 and handle equals "Ava" then\n  say "OK"\notherwise\n  say "NO"`,
          expectedOutput: ["OK"],
        },
        {
          name: "Repeat loop executes exact count",
          code: `set n to 0\nrepeat 3 times\n  set n to n plus 1\n  say n`,
          expectedOutput: ["1", "2", "3"],
        },
      ],
    },
  },

  hinglish: {
    id: "hinglish",
    label: "Hinglish",
    tagline: "Hindi + English keywords with explicit 'bas' block endings",
    preview: [
      'batao "Namaste duniya!"',
      "agar score bada 5 to",
    ],
    ir: {
      meta: {
        name: "Hinglish",
        author: "langbuildX",
        version: IR_VERSION,
        paradigm: "procedural",
        caseSensitive: false,
        commentPrefix: "//",
        blockStyle: "end_keyword",
        endKeyword: "bas",
        syntax: {
          blockStyle: "end_keyword",
          endKeyword: "bas",
          statementSeparator: "newline",
          openBlockToken: "{",
          closeBlockToken: "}",
          stringQuotes: '"',
        },
      },
      capabilities: ["logic", "canvas"],
      operators: {
        "+": "jodo",
        "-": "ghatao",
        "*": "guna",
        "/": "bhag",
        "==": "barabar",
        "!=": "nahi",
        ">": "bada",
        "<": "chhota",
        and: "aur",
        or: "ya",
      },
      rules: [
        {
          id: "batao",
          action: "PRINT",
          pattern: "batao {expr}",
          description: "Output mein text ya value dikhao",
          example: 'batao "Namaste!"',
        },
        {
          id: "rakho",
          action: "SET_VAR",
          pattern: "rakho {name} = {expr}",
          description: "Variable mein value rakho",
          example: "rakho score = 10 jodo 5",
        },
        {
          id: "agar",
          action: "IF",
          pattern: "agar {cond} to",
          description: "Condition sahi ho to andar ki lines chalao",
          example: "agar score bada 10 to",
        },
        {
          id: "warna",
          action: "ELSE",
          pattern: "warna",
          description: "Condition galat ho to ye lines chalao",
          example: "warna",
        },
        {
          id: "dohrao",
          action: "REPEAT_N",
          pattern: "dohrao {count} baar",
          description: "Ek kaam ko kai baar dohrao",
          example: "dohrao 3 baar",
        },
        {
          id: "jabtak",
          action: "WHILE",
          pattern: "jabtak {cond}",
          description: "Jab tak condition sahi ho tab tak chalao",
          example: "jabtak i chhota 4",
        },
        {
          id: "saaf",
          action: "CLEAR_CANVAS",
          pattern: "canvas saaf",
          description: "Canvas ko saaf karo",
          example: "canvas saaf",
        },
        {
          id: "gola",
          action: "DRAW_CIRCLE",
          pattern: "gola {x} {y} {r} {color}",
          description: "Canvas par ek gola banao",
          example: 'gola 160 120 30 "#6ea8fe"',
        },
      ],
      starterCode: `// Hinglish mein coding — har block "bas" se band hota hai!
rakho naam = "Riya"
rakho score = 8 jodo 7
batao "Namaste, " jodo naam jodo "!"

agar score bada 10 aur score nahi 99 to
  batao "Shabaash! High score: " jodo score
warna
  batao "Aur try karo!"
bas

rakho i = 1
dohrao 3 baar
  batao "Round " jodo i
  rakho i = i jodo 1
bas`,
      tests: [
        {
          name: "IF / ELSE closed by single 'bas'",
          code: `rakho x = 5\nagar x bada 10 to\n  batao "BADA"\nwarna\n  batao "CHHOTA"\nbas\nbatao "DONE"`,
          expectedOutput: ["CHHOTA", "DONE"],
        },
        {
          name: "While loop with custom operators",
          code: `rakho i = 0\njabtak i chhota 3\n  rakho i = i jodo 1\n  batao i\nbas`,
          expectedOutput: ["1", "2", "3"],
        },
        {
          name: "String literal keeps Hinglish words untouched",
          code: `batao "chhota aur bada"`,
          expectedOutput: ["chhota aur bada"],
        },
      ],
    },
  },

  "mini-game-script": {
    id: "mini-game-script",
    label: "Mini Game-Script",
    tagline: "Draw colorful worlds and sprites on a 320×240 canvas",
    preview: [
      "clear",
      'circle 160 120 34 "#6ea8fe"',
    ],
    ir: {
      meta: {
        name: "Mini Game-Script",
        author: "langbuildX",
        version: IR_VERSION,
        paradigm: "procedural",
        caseSensitive: false,
        commentPrefix: "//",
        blockStyle: "indent",
        endKeyword: "end",
        syntax: {
          blockStyle: "indent",
          endKeyword: "end",
          statementSeparator: "newline",
          openBlockToken: "{",
          closeBlockToken: "}",
          stringQuotes: '"',
        },
      },
      capabilities: ["logic", "canvas"],
      operators: {
        "+": "+",
        "-": "-",
        "*": "*",
        "/": "/",
        "==": "==",
        "!=": "!=",
        ">": ">",
        "<": "<",
        and: "and",
        or: "or",
      },
      rules: [
        {
          id: "clear",
          action: "CLEAR_CANVAS",
          pattern: "clear",
          description: "Wipe the 320×240 canvas",
          example: "clear",
        },
        {
          id: "circle",
          action: "DRAW_CIRCLE",
          pattern: "circle {x} {y} {r} {color}",
          description: "Draw a circle at (x, y) with radius r",
          example: 'circle 160 120 28 "#6ea8fe"',
        },
        {
          id: "rect",
          action: "DRAW_RECT",
          pattern: "rect {x} {y} {w} {h} {color}",
          description: "Draw a rectangle at (x, y)",
          example: 'rect 0 190 320 50 "#1f3a2e"',
        },
        {
          id: "line",
          action: "DRAW_LINE",
          pattern: "line {x1} {y1} {x2} {y2} {color}",
          description: "Draw a line from (x1, y1) to (x2, y2)",
          example: 'line 20 20 300 20 "#fbbf24"',
        },
        {
          id: "log",
          action: "PRINT",
          pattern: "log {expr}",
          description: "Print a message to Output",
          example: 'log "Scene drawn!"',
        },
        {
          id: "let",
          action: "SET_VAR",
          pattern: "let {name} = {expr}",
          description: "Store a value in a variable",
          example: "let x = 40",
        },
        {
          id: "if",
          action: "IF",
          pattern: "if {cond}",
          description: "Run indented lines when true",
          example: "if x > 100",
        },
        {
          id: "else",
          action: "ELSE",
          pattern: "else",
          description: "Run indented lines when false",
          example: "else",
        },
        {
          id: "repeat",
          action: "REPEAT_N",
          pattern: "repeat {count}",
          description: "Repeat indented lines N times",
          example: "repeat 5",
        },
        {
          id: "while",
          action: "WHILE",
          pattern: "while {cond}",
          description: "Loop while condition is true",
          example: "while x < 280",
        },
      ],
      starterCode: `// Build a night-sky mini scene!
clear
rect 0 0 320 240 "#0b1020"
rect 0 185 320 55 "#162923"

// Glowing moon
circle 248 56 26 "#fbbf24"
circle 258 50 22 "#0b1020"

// Star field with a loop
let sx = 28
repeat 6
  let sx2 = sx + 18
  circle sx 34 2 "#edf2f7"
  circle sx2 72 1.5 "#6ea8fe"
  let sx = sx + 48

// Little planet orbs on the horizon
let px = 48
repeat 4
  circle px 168 18 "#6ea8fe"
  circle px 168 8 "#4ade80"
  let px = px + 74

line 0 185 320 185 "#4ade80"
log "Mini Game-Script scene ready!"`,
      tests: [
        {
          name: "Draws shapes and logs ready message",
          code: `clear\ncircle 100 100 20 "#6ea8fe"\nlog "OK"`,
          expectedOutput: ["OK"],
        },
        {
          name: "If/else branch works inside indent block",
          code: `let score = 50\nif score > 40\n  log "WIN"\nelse\n  log "TRY"`,
          expectedOutput: ["WIN"],
        },
      ],
    },
  },

  "quest-script": {
    id: "quest-script",
    label: "QuestScript",
    tagline: "Interactive branching stories with scenes, flags & choices",
    preview: [
      "[scene gate]",
      'tell "You stand before the Misty Gate."',
    ],
    ir: {
      meta: {
        name: "QuestScript",
        author: "langbuildX",
        version: IR_VERSION,
        paradigm: "story",
        caseSensitive: false,
        commentPrefix: "#",
        blockStyle: "section_headers",
        endKeyword: "end",
        syntax: {
          blockStyle: "section_headers",
          endKeyword: "end",
          statementSeparator: "newline",
          openBlockToken: "{",
          closeBlockToken: "}",
          stringQuotes: '"',
        },
      },
      capabilities: ["story"],
      operators: {
        "+": "+",
        "-": "-",
        "*": "*",
        "/": "/",
        "==": "==",
        "!=": "!=",
        ">": ">",
        "<": "<",
        and: "and",
        or: "or",
      },
      rules: [
        {
          id: "scene",
          action: "SCENE_DEF",
          pattern: "[scene {id}]",
          description: "Start a new story scene section",
          example: "[scene gate]",
        },
        {
          id: "tell",
          action: "NARRATION",
          pattern: "tell {text}",
          description: "Add a narration line to the current scene",
          example: 'tell "A lantern flickers ahead."',
        },
        {
          id: "flag",
          action: "SET_FLAG",
          pattern: "flag {name} = {value}",
          description: "Set a story flag to true or false",
          example: "flag has_key = true",
        },
        {
          id: "if-choice",
          action: "IF_FLAG",
          pattern: "when {flag} choice {label} -> {target}",
          description: "Offer a choice only when a flag is true",
          example: 'when has_key choice "Unlock the vault" -> vault',
        },
        {
          id: "choice",
          action: "CHOICE",
          pattern: "choice {label} -> {target}",
          description: "Add a branching choice to another scene",
          example: 'choice "Enter the garden" -> garden',
        },
        {
          id: "goto",
          action: "GOTO_SCENE",
          pattern: "goto {target}",
          description: "Jump straight to another scene",
          example: "goto victory",
        },
      ],
      starterCode: `# QuestScript — 3-step branching adventure
[scene gate]
tell "You stand before the Misty Gate at dusk."
tell "A brass key glints beside the mossy lantern."
flag has_key = true
choice "Walk into the Moonlit Garden" -> garden
when has_key choice "Unlock the Secret Vault" -> vault

[scene garden]
tell "Silver fireflies swirl around an ancient sundial."
tell "A hidden stone arch shimmers open ahead."
choice "Step through the arch" -> victory
choice "Return to the Misty Gate" -> gate

[scene vault]
tell "The heavy vault door swings open to reveal a star map."
tell "You found the lost compass of the valley!"
choice "Claim your victory" -> victory

[scene victory]
tell "Dawn breaks over the valley. Your quest is complete!"
choice "Play again" -> gate`,
      tests: [
        {
          name: "Scene with narration and choice compiles cleanly",
          code: `[scene start]\ntell "Hello adventurer"\nchoice "Finish" -> end\n\n[scene end]\ntell "The end"`,
          expectedOutput: [],
        },
        {
          name: "Conditional flag choice compiles cleanly",
          code: `[scene gate]\nflag has_key = true\nwhen has_key choice "Open Vault" -> vault\n\n[scene vault]\ntell "Inside the vault!"`,
          expectedOutput: [],
        },
      ],
    },
  },

  "flow-data": {
    id: "flow-data",
    label: "FlowData",
    tagline: "Arrow-chained data pipelines with tables & SVG charts",
    preview: [
      'table sales "region,revenue"',
      "filter revenue > 250 -> show table",
    ],
    ir: {
      meta: {
        name: "FlowData",
        author: "langbuildX",
        version: IR_VERSION,
        paradigm: "pipeline",
        caseSensitive: false,
        commentPrefix: "#",
        blockStyle: "indent",
        endKeyword: "end",
        syntax: {
          blockStyle: "indent",
          endKeyword: "end",
          statementSeparator: "arrow",
          openBlockToken: "{",
          closeBlockToken: "}",
          stringQuotes: '"',
        },
      },
      capabilities: ["data", "logic"],
      operators: {
        "+": "+",
        "-": "-",
        "*": "*",
        "/": "/",
        "==": "==",
        "!=": "!=",
        ">": ">",
        "<": "<",
        and: "and",
        or: "or",
      },
      rules: [
        {
          id: "table",
          action: "DATA_LOAD",
          pattern: "table {name} {cols}",
          description: "Create a new dataset table with comma-separated columns",
          example: 'table sales "region,revenue,units"',
        },
        {
          id: "add",
          action: "DATA_ADD_ROW",
          pattern: "add {row}",
          description: "Append a comma-separated row to the active table",
          example: 'add "North,420,14"',
        },
        {
          id: "filter",
          action: "DATA_FILTER",
          pattern: "filter {field} {op} {value}",
          description: "Keep rows matching a comparison",
          example: "filter revenue > 250",
        },
        {
          id: "sort",
          action: "DATA_SORT",
          pattern: "sort {field} {dir}",
          description: "Sort rows ascending (asc) or descending (desc)",
          example: "sort revenue desc",
        },
        {
          id: "count",
          action: "DATA_AGGREGATE",
          pattern: "count {field}",
          description: "Count rows for a field",
          example: "count region",
        },
        {
          id: "sum",
          action: "DATA_AGGREGATE",
          pattern: "sum {field}",
          description: "Sum numeric values in a column",
          example: "sum revenue",
        },
        {
          id: "show-table",
          action: "RENDER_TABLE",
          pattern: "show table",
          description: "Render the active table as an HTML table view",
          example: "show table",
        },
        {
          id: "chart",
          action: "RENDER_BAR_CHART",
          pattern: "chart {x} {y}",
          description: "Render an SVG bar chart for columns x and y",
          example: "chart region revenue",
        },
        {
          id: "say",
          action: "PRINT",
          pattern: "say {expr}",
          description: "Print a summary message to Output",
          example: 'say "Pipeline complete!"',
        },
      ],
      starterCode: `# Build a quarterly sales pipeline with arrow chaining
table sales "region,revenue,units" -> add "North,420,14" -> add "South,280,9" -> add "West,510,17" -> add "East,195,6"
filter revenue > 250 -> sort revenue desc -> sum revenue -> show table -> chart region revenue
say "Sales pipeline ready!"`,
      tests: [
        {
          name: "Arrow pipeline loads, filters, renders, and logs",
          code: `table sales "region,revenue" -> add "North,400" -> add "East,100" -> filter revenue > 200 -> show table\nsay "DONE"`,
          expectedOutput: ["DONE"],
        },
        {
          name: "Sort and chart pipeline runs cleanly",
          code: `table items "name,qty" -> add "A,5" -> add "B,12" -> sort qty desc -> chart name qty\nsay "OK"`,
          expectedOutput: ["OK"],
        },
      ],
    },
  },

  "beat-lang": {
    id: "beat-lang",
    label: "BeatLang",
    tagline: "Live synth, chords & drum loops in a compact music DSL",
    preview: [
      "tempo 116",
      'chord "C4,E4,G4" 1',
    ],
    ir: {
      meta: {
        name: "BeatLang",
        author: "langbuildX",
        version: IR_VERSION,
        paradigm: "music",
        caseSensitive: false,
        commentPrefix: "#",
        blockStyle: "indent",
        endKeyword: "end",
        syntax: {
          blockStyle: "indent",
          endKeyword: "end",
          statementSeparator: "newline",
          openBlockToken: "{",
          closeBlockToken: "}",
          stringQuotes: '"',
        },
      },
      capabilities: ["music"],
      operators: {
        "+": "+",
        "-": "-",
        "*": "*",
        "/": "/",
        "==": "==",
        "!=": "!=",
        ">": ">",
        "<": "<",
        and: "and",
        or: "or",
      },
      rules: [
        {
          id: "tempo",
          action: "SET_TEMPO",
          pattern: "tempo {bpm}",
          description: "Set playback tempo in beats per minute",
          example: "tempo 116",
        },
        {
          id: "note",
          action: "PLAY_NOTE",
          pattern: "note {pitch} {beats}",
          description: "Play a single synth note for a duration in beats",
          example: 'note "E4" 0.5',
        },
        {
          id: "chord",
          action: "PLAY_CHORD",
          pattern: "chord {pitches} {beats}",
          description: "Play a comma-separated chord for a duration in beats",
          example: 'chord "C4,E4,G4" 1',
        },
        {
          id: "drum",
          action: "PLAY_DRUM",
          pattern: "drum {kind} {beats}",
          description: "Trigger a drum hit (kick, snare, hihat)",
          example: 'drum "kick" 1',
        },
        {
          id: "rest",
          action: "REST",
          pattern: "rest {beats}",
          description: "Pause for a duration in beats",
          example: "rest 0.5",
        },
        {
          id: "loop",
          action: "LOOP_PATTERN",
          pattern: "loop",
          description: "Enable continuous looping of the pattern",
          example: "loop",
        },
      ],
      starterCode: `# Catchy 4-bar synth + kick/snare/hihat loop
tempo 116
loop

# Bar 1
drum "kick" 1
chord "C4,E4,G4" 1
drum "hihat" 0.5
note "E4" 0.5
drum "snare" 1

# Bar 2
note "G4" 0.5
note "A4" 0.5
drum "kick" 1
chord "F4,A4,C5" 1
drum "hihat" 0.5
note "C5" 0.5

# Bar 3
drum "snare" 1
chord "G4,B4,D5" 1
drum "kick" 1
note "B4" 0.5
note "G4" 0.5

# Bar 4
drum "snare" 1
drum "hihat" 0.5
chord "C4,E4,G4" 1
rest 0.5`,
      tests: [
        {
          name: "Basic tempo, note, and drum sequence compiles cleanly",
          code: `tempo 120\ndrum "kick" 1\nnote "C4" 0.5\nchord "C4,E4,G4" 1\nrest 0.5`,
          expectedOutput: [],
        },
        {
          name: "Loop flag activates without errors",
          code: `tempo 100\nloop\nnote "A4" 1`,
          expectedOutput: [],
        },
      ],
    },
  },

  "smarthome-rules": {
    id: "smarthome-rules",
    label: "SmartHome Rules",
    tagline: "Event-driven state machines & automation triggers",
    preview: [
      'state light = "off"',
      'when "Motion Detected" -> set light = "on"',
    ],
    ir: {
      meta: {
        name: "SmartHome Rules",
        author: "langbuildX",
        version: IR_VERSION,
        paradigm: "rules",
        caseSensitive: false,
        commentPrefix: "#",
        blockStyle: "indent",
        endKeyword: "end",
        syntax: {
          blockStyle: "indent",
          endKeyword: "end",
          statementSeparator: "newline",
          openBlockToken: "{",
          closeBlockToken: "}",
          stringQuotes: '"',
        },
      },
      capabilities: ["rules"],
      operators: {
        "+": "+",
        "-": "-",
        "*": "*",
        "/": "/",
        "==": "==",
        "!=": "!=",
        ">": ">",
        "<": "<",
        and: "and",
        or: "or",
      },
      rules: [
        {
          id: "state",
          action: "DEFINE_STATE",
          pattern: "state {name} = {value}",
          description: "Declare a tracked device state with an initial value",
          example: 'state light = "off"',
        },
        {
          id: "when-set",
          action: "ON_TRIGGER",
          pattern: "when {event} -> set {name} = {value}",
          description: "Update a state when an event fires",
          example: 'when "Motion Detected" -> set light = "on"',
        },
        {
          id: "when-say",
          action: "ON_TRIGGER",
          pattern: "when {event} -> say {message}",
          description: "Log a message when an event fires",
          example: 'when "Night Mode" -> say "House locked."',
        },
        {
          id: "emit",
          action: "EMIT_EVENT",
          pattern: "emit {event}",
          description: "Fire an event immediately to trigger matching rules",
          example: 'emit "Motion Detected"',
        },
        {
          id: "transition",
          action: "TRANSITION_STATE",
          pattern: "transition {name} to {value}",
          description: "Transition a named state to a new value",
          example: 'transition door to "locked"',
        },
      ],
      starterCode: `# SmartHome device states
state light = "off"
state door = "locked"
state thermostat = 21

# Automation triggers
when "Motion Detected" -> set light = "on"
when "Motion Detected" -> say "Hallway motion detected — lights turned on."
when "Night Mode" -> set light = "dim"
when "Night Mode" -> set door = "locked"
when "Night Mode" -> set thermostat = 18
when "Night Mode" -> say "Night Mode active: doors locked, thermostat set to 18."
when "Good Morning" -> set light = "on"
when "Good Morning" -> set thermostat = 22
when "Good Morning" -> say "Good morning! Warming up the living room."

# Fire an initial event
emit "Motion Detected"`,
      tests: [
        {
          name: "State definition and event trigger compile cleanly",
          code: `state light = "off"\nwhen "Motion Detected" -> set light = "on"\nemit "Motion Detected"`,
          expectedOutput: [],
        },
        {
          name: "Night Mode multi-action trigger compiles cleanly",
          code: `state door = "unlocked"\nstate thermostat = 21\nwhen "Night Mode" -> set door = "locked"\nwhen "Night Mode" -> set thermostat = 18\nemit "Night Mode"`,
          expectedOutput: [],
        },
      ],
    },
  },
};

export const BLANK_IR = {
  meta: {
    name: "My Custom Language",
    author: "You",
    version: IR_VERSION,
    paradigm: "custom",
    caseSensitive: false,
    commentPrefix: "#",
    blockStyle: "indent",
    endKeyword: "end",
    syntax: {
      blockStyle: "indent",
      endKeyword: "end",
      statementSeparator: "newline",
      openBlockToken: "{",
      closeBlockToken: "}",
      stringQuotes: '"',
    },
  },
  capabilities: ["logic"],
  operators: {
    "+": "+",
    "-": "-",
    "*": "*",
    "/": "/",
    "==": "==",
    "!=": "!=",
    ">": ">",
    "<": "<",
    and: "and",
    or: "or",
  },
  rules: [
    {
      id: "print",
      action: "PRINT",
      pattern: "show {expr}",
      description: "Print a message or value",
      example: 'show "Hello from my new language!"',
    },
    {
      id: "set",
      action: "SET_VAR",
      pattern: "make {name} = {expr}",
      description: "Store a value in a variable",
      example: "make x = 42",
    },
    {
      id: "if",
      action: "IF",
      pattern: "when {cond}",
      description: "Run lines if condition is true",
      example: "when x > 10",
    },
    {
      id: "else",
      action: "ELSE",
      pattern: "else",
      description: "Fallback branch",
      example: "else",
    },
    {
      id: "repeat",
      action: "REPEAT_N",
      pattern: "do {count} times",
      description: "Repeat lines N times",
      example: "do 3 times",
    },
    {
      id: "while",
      action: "WHILE",
      pattern: "loop while {cond}",
      description: "Repeat lines while condition is true",
      example: "loop while x < 50",
    },
  ],
  starterCode: `# Start inventing your own language!
make greeting = "Hello, world!"
show greeting`,
  tests: [
    {
      name: "Prints greeting",
      code: `show "Hi!"`,
      expectedOutput: ["Hi!"],
    },
  ],
};
