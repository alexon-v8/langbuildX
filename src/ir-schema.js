/**
 * langbuildX — Intermediate Representation (IR) Schema, Validator & Starter Presets
 * Strictly zero-dependency ES2022 module.
 */

export const IR_VERSION = "1.0.0";

export const VALID_ACTIONS = Object.freeze([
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

/**
 * Deep clone helper for IR objects (pure JSON-safe).
 */
export function cloneIR(ir) {
  return JSON.parse(JSON.stringify(ir));
}

/**
 * Validates an IR object and returns { valid: boolean, errors: string[] }.
 */
export function validateIR(ir) {
  const errors = [];
  if (!ir || typeof ir !== "object" || Array.isArray(ir)) {
    return { valid: false, errors: ["IR must be a plain object."] };
  }

  // meta
  if (!ir.meta || typeof ir.meta !== "object") {
    errors.push("Missing required 'meta' object.");
  } else {
    if (typeof ir.meta.name !== "string" || !ir.meta.name.trim()) {
      errors.push("'meta.name' must be a non-empty string.");
    }
    if (ir.meta.version !== undefined && typeof ir.meta.version !== "string") {
      errors.push("'meta.version' must be a string.");
    }
    if (ir.meta.caseSensitive !== undefined && typeof ir.meta.caseSensitive !== "boolean") {
      errors.push("'meta.caseSensitive' must be a boolean.");
    }
    if (ir.meta.commentPrefix !== undefined && typeof ir.meta.commentPrefix !== "string") {
      errors.push("'meta.commentPrefix' must be a string.");
    }
    if (!["indent", "end_keyword"].includes(ir.meta.blockStyle)) {
      errors.push("'meta.blockStyle' must be \"indent\" or \"end_keyword\".");
    }
    if (
      ir.meta.blockStyle === "end_keyword" &&
      (typeof ir.meta.endKeyword !== "string" || !ir.meta.endKeyword.trim())
    ) {
      errors.push("'meta.endKeyword' must be a non-empty string when blockStyle is \"end_keyword\".");
    }
  }

  // operators
  if (!ir.operators || typeof ir.operators !== "object" || Array.isArray(ir.operators)) {
    errors.push("Missing required 'operators' object.");
  } else {
    for (const [opKey, opVal] of Object.entries(ir.operators)) {
      if (!VALID_OPERATORS.includes(opKey)) {
        errors.push(`Unknown operator key '${opKey}'.`);
      }
      if (typeof opVal !== "string" || !opVal.trim()) {
        errors.push(`Operator '${opKey}' must map to a non-empty string.`);
      }
    }
  }

  // rules
  if (!Array.isArray(ir.rules)) {
    errors.push("'rules' must be an array.");
  } else {
    ir.rules.forEach((rule, idx) => {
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
  if (ir.tests !== undefined) {
    if (!Array.isArray(ir.tests)) {
      errors.push("'tests' must be an array if provided.");
    } else {
      ir.tests.forEach((test, idx) => {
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
 * Starter Presets
 * - English-Like: blockStyle "indent"
 * - Hinglish: blockStyle "end_keyword" ("bas")
 * - Mini Game-Script: blockStyle "indent" with rich 2D Canvas drawing
 */
export const PRESETS = {
  "english-like": {
    id: "english-like",
    label: "English-Like",
    tagline: "Plain sentences that read like everyday English",
    preview: [
      'set score to 10 plus 5',
      'say "Score is " plus score',
    ],
    ir: {
      meta: {
        name: "English-Like",
        author: "langbuildX",
        version: IR_VERSION,
        caseSensitive: false,
        commentPrefix: "#",
        blockStyle: "indent",
        endKeyword: "end",
      },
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
      'agar score bada 5 to',
    ],
    ir: {
      meta: {
        name: "Hinglish",
        author: "langbuildX",
        version: IR_VERSION,
        caseSensitive: false,
        commentPrefix: "//",
        blockStyle: "end_keyword",
        endKeyword: "bas",
      },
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
      'clear',
      'circle 160 120 34 "#6ea8fe"',
    ],
    ir: {
      meta: {
        name: "Mini Game-Script",
        author: "langbuildX",
        version: IR_VERSION,
        caseSensitive: false,
        commentPrefix: "//",
        blockStyle: "indent",
        endKeyword: "end",
      },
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
};

export const BLANK_IR = {
  meta: {
    name: "My Custom Language",
    author: "You",
    version: IR_VERSION,
    caseSensitive: false,
    commentPrefix: "#",
    blockStyle: "indent",
    endKeyword: "end",
  },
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
