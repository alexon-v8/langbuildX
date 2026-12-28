/**
 * langbuildX — Tier 0 Built-In Instant Auto-AI ("langbuildX Auto")
 * 0 MB, 100% offline deterministic Language Synthesizer & Repair Engine.
 * Strictly zero-dependency ES2022 module.
 *
 * Every proposal is mutated/generated as validated IR v2.0.0 JSON and verified
 * through validateIR -> compile -> runInSandboxAsync -> computeRuleDiff.
 */

import {
  IR_VERSION,
  PRESETS,
  cloneIR,
  migrateIR,
  validateIR,
} from "./ir-schema.js";
import { compile } from "./compiler.js";
import { runInSandboxAsync } from "./sandbox.js";
import { computeRuleDiff } from "./ai-agent.js";

const SLOT_RE = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g;

const LEXICONS = Object.freeze({
  spanish: {
    id: "spanish",
    displayName: "Spanish",
    metaName: "Español-Lang",
    endKeyword: "fin",
    commentPrefix: "#",
    operators: {
      "+": "mas",
      "-": "menos",
      "*": "por",
      "/": "entre",
      "==": "igual",
      "!=": "distinto",
      ">": "mayor",
      "<": "menor",
      and: "y",
      or: "o",
    },
    patterns: {
      PRINT: "di {expr}",
      SET_VAR: "pon {name} = {expr}",
      IF: "si {cond} entonces",
      ELSE: "sino",
      REPEAT_N: "repetir {count} veces",
      WHILE: "mientras {cond}",
      CLEAR_CANVAS: "limpiar lienzo",
      DRAW_CIRCLE: "circulo {x}, {y} tam {r} color {color}",
      DRAW_RECT: "caja {x}, {y} ancho {w} alto {h} color {color}",
      DRAW_LINE: "linea desde {x1}, {y1} hasta {x2}, {y2} color {color}",
    },
    greeting: "Hola",
    bonusMsg: "Excelente!",
    fallbackMsg: "Sigue intentando!",
    stepPrefix: "Paso",
    doneMsg: "LISTO",
    okMsg: "SI",
    noMsg: "NO",
    sampleName: "Mundo",
  },
  hindi: {
    id: "hindi",
    displayName: "Hindi",
    metaName: "हिंदी-लैंग",
    endKeyword: "बस",
    commentPrefix: "#",
    operators: {
      "+": "जोड़",
      "-": "घटा",
      "*": "गुणा",
      "/": "भाग",
      "==": "बराबर",
      "!=": "नहीं",
      ">": "बड़ा",
      "<": "छोटा",
      and: "और",
      or: "या",
    },
    patterns: {
      PRINT: "बोलो {expr}",
      SET_VAR: "रखो {name} = {expr}",
      IF: "अगर {cond} तो",
      ELSE: "वरना",
      REPEAT_N: "दोहराओ {count} बार",
      WHILE: "जबतक {cond}",
      CLEAR_CANVAS: "कैनवास साफ",
      DRAW_CIRCLE: "गोला {x} {y} {r} {color}",
      DRAW_RECT: "डिब्बा {x} {y} {w} {h} {color}",
      DRAW_LINE: "रेखा {x1} {y1} {x2} {y2} {color}",
    },
    greeting: "नमस्ते",
    bonusMsg: "शाबाश!",
    fallbackMsg: "कोशिश करो!",
    stepPrefix: "चरण",
    doneMsg: "हो गया",
    okMsg: "सही",
    noMsg: "गलत",
    sampleName: "दुनिया",
  },
  hinglish: {
    id: "hinglish",
    displayName: "Hinglish",
    metaName: "Hinglish",
    endKeyword: "bas",
    commentPrefix: "//",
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
    patterns: {
      PRINT: "batao {expr}",
      SET_VAR: "rakho {name} = {expr}",
      IF: "agar {cond} to",
      ELSE: "warna",
      REPEAT_N: "dohrao {count} baar",
      WHILE: "jabtak {cond}",
      CLEAR_CANVAS: "canvas saaf",
      DRAW_CIRCLE: "gola {x} {y} {r} {color}",
      DRAW_RECT: "dibba {x} {y} {w} {h} {color}",
      DRAW_LINE: "rekha {x1} {y1} {x2} {y2} {color}",
    },
    greeting: "Namaste",
    bonusMsg: "Shabaash!",
    fallbackMsg: "Aur try karo!",
    stepPrefix: "Round",
    doneMsg: "DONE",
    okMsg: "SAHI",
    noMsg: "GALAT",
    sampleName: "Riya",
  },
  bengali: {
    id: "bengali",
    displayName: "Bengali",
    metaName: "বাংলা-ল্যাং",
    endKeyword: "শেষ",
    commentPrefix: "#",
    operators: {
      "+": "যোগ",
      "-": "বিয়োগ",
      "*": "গুণ",
      "/": "ভাগ",
      "==": "সমান",
      "!=": "নয়",
      ">": "বড়",
      "<": "ছোট",
      and: "এবং",
      or: "বা",
    },
    patterns: {
      PRINT: "বলো {expr}",
      SET_VAR: "রাখো {name} = {expr}",
      IF: "যদি {cond} তবে",
      ELSE: "নইলে",
      REPEAT_N: "ঘোরাও {count} বার",
      WHILE: "যতক্ষণ {cond}",
      CLEAR_CANVAS: "ক্যানভাস পরিষ্কার",
      DRAW_CIRCLE: "বৃত্ত {x} {y} {r} {color}",
      DRAW_RECT: "বাক্স {x} {y} {w} {h} {color}",
      DRAW_LINE: "রেখা {x1} {y1} {x2} {y2} {color}",
    },
    greeting: "নমস্কার",
    bonusMsg: "দারুণ!",
    fallbackMsg: "আবার চেষ্টা করো!",
    stepPrefix: "ধাপ",
    doneMsg: "শেষ",
    okMsg: "হ্যাঁ",
    noMsg: "না",
    sampleName: "বাংলা",
  },
  french: {
    id: "french",
    displayName: "French",
    metaName: "Français-Lang",
    endKeyword: "fin",
    commentPrefix: "#",
    operators: {
      "+": "plus",
      "-": "moins",
      "*": "fois",
      "/": "divise",
      "==": "egal",
      "!=": "different",
      ">": "sup",
      "<": "inf",
      and: "et",
      or: "ou",
    },
    patterns: {
      PRINT: "dire {expr}",
      SET_VAR: "mets {name} = {expr}",
      IF: "si {cond} alors",
      ELSE: "sinon",
      REPEAT_N: "repeter {count} fois",
      WHILE: "tantque {cond}",
      CLEAR_CANVAS: "effacer toile",
      DRAW_CIRCLE: "cercle {x}, {y} taille {r} couleur {color}",
      DRAW_RECT: "boite {x}, {y} largeur {w} hauteur {h} couleur {color}",
      DRAW_LINE: "ligne de {x1}, {y1} a {x2}, {y2} couleur {color}",
    },
    greeting: "Bonjour",
    bonusMsg: "Bravo!",
    fallbackMsg: "Continue!",
    stepPrefix: "Etape",
    doneMsg: "PRET",
    okMsg: "OUI",
    noMsg: "NON",
    sampleName: "Monde",
  },
  german: {
    id: "german",
    displayName: "German",
    metaName: "Deutsch-Lang",
    endKeyword: "ende",
    commentPrefix: "#",
    operators: {
      "+": "plus",
      "-": "minus",
      "*": "mal",
      "/": "durch",
      "==": "gleich",
      "!=": "ungleich",
      ">": "groesser",
      "<": "kleiner",
      and: "und",
      or: "oder",
    },
    patterns: {
      PRINT: "sage {expr}",
      SET_VAR: "setze {name} = {expr}",
      IF: "wenn {cond} dann",
      ELSE: "sonst",
      REPEAT_N: "wiederhole {count} mal",
      WHILE: "solange {cond}",
      CLEAR_CANVAS: "leinwand leeren",
      DRAW_CIRCLE: "kreis {x}, {y} groesse {r} farbe {color}",
      DRAW_RECT: "kasten {x}, {y} breite {w} hoehe {h} farbe {color}",
      DRAW_LINE: "linie von {x1}, {y1} bis {x2}, {y2} farbe {color}",
    },
    greeting: "Hallo",
    bonusMsg: "Super!",
    fallbackMsg: "Weiter so!",
    stepPrefix: "Schritt",
    doneMsg: "FERTIG",
    okMsg: "JA",
    noMsg: "NEIN",
    sampleName: "Welt",
  },
  japanese: {
    id: "japanese",
    displayName: "Japanese (Romaji)",
    metaName: "Nihongo-Script",
    endKeyword: "owari",
    commentPrefix: "#",
    operators: {
      "+": "tasu",
      "-": "hiku",
      "*": "kakeru",
      "/": "waru",
      "==": "onaji",
      "!=": "chigau",
      ">": "ookii",
      "<": "chiisai",
      and: "katsu",
      or: "matawa",
    },
    patterns: {
      PRINT: "iu {expr}",
      SET_VAR: "oku {name} = {expr}",
      IF: "moshi {cond} nara",
      ELSE: "soreigai",
      REPEAT_N: "kurikaesu {count} kai",
      WHILE: "aida {cond}",
      CLEAR_CANVAS: "kesu",
      DRAW_CIRCLE: "maru {x} {y} {r} {color}",
      DRAW_RECT: "shikaku {x} {y} {w} {h} {color}",
      DRAW_LINE: "sen {x1} {y1} {x2} {y2} {color}",
    },
    greeting: "Konnichiwa",
    bonusMsg: "Sugoi!",
    fallbackMsg: "Ganbatte!",
    stepPrefix: "Step",
    doneMsg: "OWARI",
    okMsg: "HAI",
    noMsg: "IIE",
    sampleName: "Sekai",
  },
  emoji: {
    id: "emoji",
    displayName: "Emoji-Lang",
    metaName: "Emoji-Lang",
    endKeyword: "🏁",
    commentPrefix: "#",
    operators: {
      "+": "➕",
      "-": "➖",
      "*": "✖️",
      "/": "➗",
      "==": "🟰",
      "!=": "≠",
      ">": ">",
      "<": "<",
      and: "&&",
      or: "||",
    },
    patterns: {
      PRINT: "📣 {expr}",
      SET_VAR: "📦 {name} = {expr}",
      IF: "🤔 {cond}",
      ELSE: "🙅",
      REPEAT_N: "🔁 {count}",
      WHILE: "♾️ {cond}",
      CLEAR_CANVAS: "🧹",
      DRAW_CIRCLE: "⚪ {x} {y} {r} {color}",
      DRAW_RECT: "🟥 {x} {y} {w} {h} {color}",
      DRAW_LINE: "📏 {x1} {y1} {x2} {y2} {color}",
    },
    greeting: "👋",
    bonusMsg: "🎉",
    fallbackMsg: "💪",
    stepPrefix: "Step",
    doneMsg: "DONE",
    okMsg: "YES",
    noMsg: "NO",
    sampleName: "World",
  },
});

const LEXICON_ALIASES = Object.freeze({
  spanish: "spanish",
  español: "spanish",
  espanol: "spanish",
  hindi: "hindi",
  devanagari: "hindi",
  "हिंदी": "hindi",
  hinglish: "hinglish",
  bengali: "bengali",
  bangla: "bengali",
  "বাংলা": "bengali",
  french: "french",
  français: "french",
  francais: "french",
  german: "german",
  deutsch: "german",
  japanese: "japanese",
  romaji: "japanese",
  nihongo: "japanese",
  emoji: "emoji",
  "emoji-lang": "emoji",
  emojis: "emoji",
});

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function fillPattern(pattern, slots) {
  return String(pattern ?? "").replace(SLOT_RE, (_, name) =>
    Object.prototype.hasOwnProperty.call(slots, name) ? String(slots[name]) : `{${name}}`
  );
}

function findRule(ir, action) {
  if (!Array.isArray(ir?.rules)) return null;
  return ir.rules.find((r) => r && r.action === action && r.pattern) || null;
}

function ensureSyntax(ir) {
  const migrated = migrateIR(ir);
  return migrated;
}

function syncLegacySyntax(ir) {
  if (!ir.meta) ir.meta = {};
  if (!ir.meta.syntax) {
    ir.meta.syntax = {
      blockStyle: ir.meta.blockStyle || "indent",
      endKeyword: ir.meta.endKeyword || "end",
      statementSeparator: "newline",
      openBlockToken: "{",
      closeBlockToken: "}",
      stringQuotes: '"',
    };
  }
  ir.meta.blockStyle = ir.meta.syntax.blockStyle;
  ir.meta.endKeyword = ir.meta.syntax.endKeyword;
  ir.meta.version = IR_VERSION;
}

function outputsMatch(actual, expected) {
  if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
  if (actual.length !== expected.length) return false;
  return actual.every((line, i) => String(line) === String(expected[i]));
}

function buildExampleForRule(rule, lex = null) {
  const g = lex?.greeting || "Hello";
  const addOp = lex?.operators?.["+"] || "+";
  const gtOp = lex?.operators?.[">"] || ">";
  const ltOp = lex?.operators?.["<"] || "<";
  switch (rule.action) {
    case "PRINT":
      return fillPattern(rule.pattern, { expr: `"${g}!"`, value: `"${g}!"`, message: `"${g}!"`, text: `"${g}!"` });
    case "SET_VAR":
      return fillPattern(rule.pattern, { name: "score", expr: `10 ${addOp} 5`, value: `10 ${addOp} 5` });
    case "IF":
      return fillPattern(rule.pattern, { cond: `score ${gtOp} 10`, condition: `score ${gtOp} 10` });
    case "ELSE":
      return rule.pattern.trim();
    case "REPEAT_N":
      return fillPattern(rule.pattern, { count: "3", times: "3" });
    case "WHILE":
      return fillPattern(rule.pattern, { cond: `count ${ltOp} 5`, condition: `count ${ltOp} 5` });
    case "CLEAR_CANVAS":
      return rule.pattern.trim();
    case "DRAW_CIRCLE":
      return fillPattern(rule.pattern, { x: "160", y: "120", r: "24", size: "24", color: '"#6ea8fe"' });
    case "DRAW_RECT":
      return fillPattern(rule.pattern, { x: "40", y: "40", w: "60", h: "30", color: '"#4ade80"' });
    case "DRAW_LINE":
      return fillPattern(rule.pattern, { x1: "0", y1: "0", x2: "100", y2: "100", color: '"#fbbf24"' });
    default:
      return rule.example || rule.pattern;
  }
}

/**
 * Format a block statement line & its closer according to active meta.syntax.
 */
function formatBlock(syntax, headerLine, bodyLines, elseLine = null, elseBodyLines = []) {
  const style = syntax?.blockStyle || "indent";
  const endKw = syntax?.endKeyword || "end";
  const openTok = syntax?.openBlockToken || "{";
  const closeTok = syntax?.closeBlockToken || "}";
  const indented = bodyLines.map((l) => `  ${l}`);
  const indentedElse = elseBodyLines.map((l) => `  ${l}`);

  if (style === "braces") {
    const out = [`${headerLine} ${openTok}`, ...indented];
    if (elseLine !== null && elseBodyLines.length > 0) {
      out.push(`${closeTok} ${elseLine} ${openTok}`, ...indentedElse, closeTok);
    } else {
      out.push(closeTok);
    }
    return out;
  }

  if (style === "end_keyword") {
    const out = [headerLine, ...indented];
    if (elseLine !== null && elseBodyLines.length > 0) {
      out.push(elseLine, ...indentedElse);
    }
    out.push(endKw);
    return out;
  }

  // indent / section_headers
  const out = [headerLine, ...indented];
  if (elseLine !== null && elseBodyLines.length > 0) {
    out.push(elseLine, ...indentedElse);
  }
  return out;
}

/**
 * Generate a guaranteed-runnable sampleProgram and matching passing tests[]
 * strictly from the IR's active rules, operators, and meta.syntax.
 */
function synthesizeSampleAndTests(ir, lex = null) {
  const syntax = ir.meta?.syntax || { blockStyle: "indent", endKeyword: "end", statementSeparator: "newline" };
  const commentPrefix = ir.meta?.commentPrefix || "#";
  const ops = ir.operators || {};
  const addOp = ops["+"] || "+";
  const gtOp = ops[">"] || ">";
  const ltOp = ops["<"] || "<";
  const eqOp = ops["=="] || "==";

  const printRule = findRule(ir, "PRINT");
  const setRule = findRule(ir, "SET_VAR");
  const ifRule = findRule(ir, "IF");
  const elseRule = findRule(ir, "ELSE");
  const repeatRule = findRule(ir, "REPEAT_N");
  const whileRule = findRule(ir, "WHILE");

  // If this is a non-procedural IR without PRINT/SET_VAR, keep existing starterCode/tests
  if (!printRule && !setRule) {
    return {
      sampleProgram: ir.starterCode || "",
      tests: Array.isArray(ir.tests) ? ir.tests : [],
    };
  }

  const say = (expr) => (printRule ? fillPattern(printRule.pattern, { expr, value: expr, message: expr, text: expr }) : "");
  const set = (name, expr) => (setRule ? fillPattern(setRule.pattern, { name, expr, value: expr }) : "");
  const ifHead = (cond) => (ifRule ? fillPattern(ifRule.pattern, { cond, condition: cond }) : "");
  const elseHead = () => (elseRule ? elseRule.pattern.trim() : "");
  const repHead = (count) => (repeatRule ? fillPattern(repeatRule.pattern, { count, times: count }) : "");
  const whileHead = (cond) => (whileRule ? fillPattern(whileRule.pattern, { cond, condition: cond }) : "");

  const greeting = lex?.greeting || "Hello";
  const sampleName = lex?.sampleName || "Builder";
  const bonusMsg = lex?.bonusMsg || "Awesome!";
  const fallbackMsg = lex?.fallbackMsg || "Keep going!";
  const stepPrefix = lex?.stepPrefix || "Step";
  const okMsg = lex?.okMsg || "OK";
  const noMsg = lex?.noMsg || "NO";
  const sep = syntax.statementSeparator || "newline";

  const sampleLines = [`${commentPrefix} ${ir.meta.name} — auto-generated sample`];

  if (setRule && printRule) {
    if (sep === "semicolon") {
      sampleLines.push(`${set("name", `"${sampleName}"`)} ; ${set("score", `10 ${addOp} 5`)} ; ${say(`"${greeting}, " ${addOp} name ${addOp} "!"`)}`);
      sampleLines.push(say(`"Score: " ${addOp} score`));
    } else if (sep === "arrow") {
      sampleLines.push(`${set("name", `"${sampleName}"`)} -> ${set("score", `10 ${addOp} 5`)} -> ${say(`"${greeting}, " ${addOp} name ${addOp} "!"`)}`);
      sampleLines.push(say(`"Score: " ${addOp} score`));
    } else {
      sampleLines.push(set("name", `"${sampleName}"`));
      sampleLines.push(set("score", `10 ${addOp} 5`));
      sampleLines.push(say(`"${greeting}, " ${addOp} name ${addOp} "!"`));
      sampleLines.push(say(`"Score: " ${addOp} score`));
    }

    if (ifRule) {
      sampleLines.push("");
      sampleLines.push(
        ...formatBlock(
          syntax,
          ifHead(`score ${gtOp} 12`),
          [say(`"${bonusMsg}"`)],
          elseRule ? elseHead() : null,
          elseRule ? [say(`"${fallbackMsg}"`)] : []
        )
      );
    }

    if (repeatRule) {
      sampleLines.push("");
      sampleLines.push(set("step", "1"));
      sampleLines.push(
        ...formatBlock(
          syntax,
          repHead("3"),
          [say(`"${stepPrefix} " ${addOp} step`), set("step", `step ${addOp} 1`)]
        )
      );
    }
  } else if (printRule) {
    sampleLines.push(say(`"${greeting}!"`));
  }

  const tests = [];

  if (setRule && printRule) {
    const arithCode =
      sep === "semicolon"
        ? `${set("a", `4 ${addOp} 6`)} ; ${say("a")}`
        : sep === "arrow"
          ? `${set("a", `4 ${addOp} 6`)} -> ${say("a")}`
          : [set("a", `4 ${addOp} 6`), say("a")].join("\n");
    tests.push({
      name: "Arithmetic & print",
      code: arithCode,
      expectedOutput: ["10"],
    });
  } else if (printRule) {
    tests.push({
      name: "Prints greeting",
      code: say(`"${greeting}"`),
      expectedOutput: [greeting],
    });
  }

  if (setRule && printRule && ifRule) {
    const condCode = [
      set("score", "20"),
      ...formatBlock(
        syntax,
        ifHead(`score ${gtOp} 10`),
        [say(`"${okMsg}"`)],
        elseRule ? elseHead() : null,
        elseRule ? [say(`"${noMsg}"`)] : []
      ),
    ].join("\n");
    tests.push({
      name: "Conditional branch",
      code: condCode,
      expectedOutput: [okMsg],
    });

    const eqCode = [
      set("score", "7"),
      ...formatBlock(
        syntax,
        ifHead(`score ${eqOp} 7`),
        [say(`"${okMsg}"`)],
        elseRule ? elseHead() : null,
        elseRule ? [say(`"${noMsg}"`)] : []
      ),
    ].join("\n");
    tests.push({
      name: "Equality check",
      code: eqCode,
      expectedOutput: [okMsg],
    });
  }

  if (setRule && printRule && repeatRule) {
    const loopCode = [
      set("n", "0"),
      ...formatBlock(syntax, repHead("3"), [set("n", `n ${addOp} 1`), say("n")]),
    ].join("\n");
    tests.push({
      name: "Repeat loop executes exact count",
      code: loopCode,
      expectedOutput: ["1", "2", "3"],
    });
  } else if (setRule && printRule && whileRule) {
    const whileCode = [
      set("i", "0"),
      ...formatBlock(syntax, whileHead(`i ${ltOp} 3`), [set("i", `i ${addOp} 1`), say("i")]),
    ].join("\n");
    tests.push({
      name: "While loop runs cleanly",
      code: whileCode,
      expectedOutput: ["1", "2", "3"],
    });
  }

  return { sampleProgram: sampleLines.join("\n"), tests };
}

/**
 * Replace occurrences of an old keyword strictly outside quoted strings.
 */
function replaceKeywordOutsideStrings(text, oldWord, newWord, caseSensitive = false) {
  if (!oldWord || !newWord) return text;
  const escaped = escapeRegExp(oldWord);
  const firstChar = [...oldWord][0];
  const lastChar = [...oldWord][oldWord.length - 1];
  const isStartWord = /[\p{L}\p{N}_]/u.test(firstChar);
  const isEndWord = /[\p{L}\p{N}_]/u.test(lastChar);
  const prefix = isStartWord ? "(?<![\\p{L}\\p{N}_])" : "";
  const suffix = isEndWord ? "(?![\\p{L}\\p{N}_])" : "";
  const re = new RegExp(`${prefix}${escaped}${suffix}`, caseSensitive ? "gu" : "giu");

  let out = "";
  let i = 0;
  let buf = "";
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      if (buf) {
        out += buf.replace(re, newWord);
        buf = "";
      }
      const quote = ch;
      out += ch;
      i += 1;
      while (i < text.length) {
        const c = text[i];
        out += c;
        if (c === "\\" && i + 1 < text.length) {
          i += 1;
          out += text[i];
        } else if (c === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
    } else {
      buf += ch;
      i += 1;
    }
  }
  if (buf) {
    out += buf.replace(re, newWord);
  }
  return out;
}

/**
 * Replace a keyword inside a rule pattern while strictly preserving {slot} placeholders.
 */
function replaceKeywordInPattern(pattern, oldWord, newWord, caseSensitive = false) {
  const escaped = escapeRegExp(oldWord);
  const firstChar = [...oldWord][0];
  const lastChar = [...oldWord][oldWord.length - 1];
  const isStartWord = /[\p{L}\p{N}_]/u.test(firstChar);
  const isEndWord = /[\p{L}\p{N}_]/u.test(lastChar);
  const prefix = isStartWord ? "(?<![\\p{L}\\p{N}_])" : "";
  const suffix = isEndWord ? "(?![\\p{L}\\p{N}_])" : "";
  const re = new RegExp(`${prefix}${escaped}${suffix}`, caseSensitive ? "gu" : "giu");

  let out = "";
  let lastIndex = 0;
  let match;
  SLOT_RE.lastIndex = 0;
  while ((match = SLOT_RE.exec(pattern)) !== null) {
    if (match.index > lastIndex) {
      out += pattern.slice(lastIndex, match.index).replace(re, newWord);
    }
    out += match[0]; // preserve {slot}
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < pattern.length) {
    out += pattern.slice(lastIndex).replace(re, newWord);
  }
  return out;
}

function makeCookingPreset() {
  return {
    meta: {
      name: "RecipeScript",
      author: "langbuildX Auto-AI",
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
      "+": "plus",
      "-": "minus",
      "*": "times",
      "/": "divided by",
      "==": "is",
      "!=": "is not",
      ">": "more than",
      "<": "less than",
      and: "and",
      or: "or",
    },
    rules: [
      {
        id: "dish",
        action: "MACRO",
        expandMode: "js",
        pattern: "dish {expr}",
        template: '__print("🍳 Recipe: " + String({expr}));',
        description: "Announce the dish name",
        example: 'dish "Masala Chai"',
      },
      {
        id: "prep",
        action: "SET_VAR",
        pattern: "prep {name} = {expr}",
        description: "Measure an ingredient amount or setting",
        example: "prep cups = 2",
      },
      {
        id: "serve",
        action: "PRINT",
        pattern: "serve {expr}",
        description: "Output a finished step or message",
        example: 'serve "Ready to enjoy!"',
      },
      {
        id: "add-note",
        action: "MACRO",
        expandMode: "js",
        pattern: "simmer {expr}",
        template: '__print("Simmering for " + String({expr}) + " mins...");',
        description: "Log a simmering step",
        example: "simmer 5",
      },
      {
        id: "if-taste",
        action: "IF",
        pattern: "if {cond} then",
        description: "Check an ingredient quantity or condition",
        example: "if cups more than 1 then",
      },
      {
        id: "else-taste",
        action: "ELSE",
        pattern: "otherwise",
        description: "Fallback step",
        example: "otherwise",
      },
      {
        id: "repeat-stir",
        action: "REPEAT_N",
        pattern: "stir {count} times",
        description: "Repeat indented kitchen steps",
        example: "stir 3 times",
      },
      {
        id: "while-boil",
        action: "WHILE",
        pattern: "while {cond}",
        description: "Keep cooking while condition holds",
        example: "while mins less than 5",
      },
    ],
    starterCode: `# RecipeScript — Cooking Mini-Language
dish "Spiced Chai"
prep cups = 2
prep spice = 1
if cups more than 1 then
  serve "Making a pot for " plus cups plus " cups!"
otherwise
  serve "Making a single cup!"
simmer 5
stir 3 times
  serve "Stirring gently..."
serve "Chai is served!"`,
    tests: [
      {
        name: "Dish & serve output",
        code: `dish "Pasta"\nserve "Hot!"`,
        expectedOutput: ["🍳 Recipe: Pasta", "Hot!"],
      },
      {
        name: "Prep & stir loop",
        code: `prep n = 0\nstir 3 times\n  prep n = n plus 1\n  serve n`,
        expectedOutput: ["1", "2", "3"],
      },
      {
        name: "Simmer macro works",
        code: `simmer 4`,
        expectedOutput: ["Simmering for 4 mins..."],
      },
    ],
  };
}

function makeQuizPreset() {
  return {
    meta: {
      name: "QuizScript",
      author: "langbuildX Auto-AI",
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
        id: "ask",
        action: "MACRO",
        expandMode: "js",
        pattern: "ask {expr}",
        template: '__print("Q: " + String({expr}));',
        description: "Display a quiz question",
        example: 'ask "What is 2 + 2?"',
      },
      {
        id: "award",
        action: "MACRO",
        expandMode: "js",
        pattern: "award {expr}",
        template: '__print("+" + String({expr}) + " pts!");',
        description: "Print awarded quiz points",
        example: "award 10",
      },
      {
        id: "score",
        action: "SET_VAR",
        pattern: "set {name} = {expr}",
        description: "Track quiz variables such as score",
        example: "set score = 0",
      },
      {
        id: "show",
        action: "PRINT",
        pattern: "show {expr}",
        description: "Print feedback or final score",
        example: 'show "Well done!"',
      },
      {
        id: "check",
        action: "IF",
        pattern: "if {cond}",
        description: "Branch on score or answer",
        example: "if score > 10",
      },
      {
        id: "else",
        action: "ELSE",
        pattern: "else",
        description: "Fallback feedback",
        example: "else",
      },
      {
        id: "rounds",
        action: "REPEAT_N",
        pattern: "repeat {count}",
        description: "Repeat quiz rounds",
        example: "repeat 3",
      },
    ],
    starterCode: `# QuizScript — Trivia & Scoring Mini-Language
set score = 0
ask "What is the capital of Japan?"
set score = score + 10
award 10
ask "What is 6 * 7?"
set score = score + 10
award 10
if score > 15
  show "Champion! Final score: " + score
else
  show "Good try! Final score: " + score`,
    tests: [
      {
        name: "Ask and award output",
        code: `ask "2+2?"\naward 5`,
        expectedOutput: ["Q: 2+2?", "+5 pts!"],
      },
      {
        name: "Score conditional",
        code: `set score = 20\nif score > 15\n  show "PASS"\nelse\n  show "RETRY"`,
        expectedOutput: ["PASS"],
      },
    ],
  };
}

function makeMathPreset() {
  return {
    meta: {
      name: "CalcLang",
      author: "langbuildX Auto-AI",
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
        id: "square",
        action: "MACRO",
        expandMode: "js",
        pattern: "square {expr}",
        template: "__print(Number({expr}) * Number({expr}));",
        description: "Print the square of a number",
        example: "square 6",
      },
      {
        id: "double",
        action: "MACRO",
        expandMode: "js",
        pattern: "double {expr}",
        template: "__print(Number({expr}) * 2);",
        description: "Print twice a number",
        example: "double 21",
      },
      {
        id: "let",
        action: "SET_VAR",
        pattern: "let {name} = {expr}",
        description: "Assign a numeric expression",
        example: "let x = 7",
      },
      {
        id: "print",
        action: "PRINT",
        pattern: "print {expr}",
        description: "Print a calculation result",
        example: "print x * 3",
      },
      {
        id: "if",
        action: "IF",
        pattern: "if {cond}",
        description: "Check a mathematical condition",
        example: "if x > 5",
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
        pattern: "repeat {count}",
        description: "Iterate a calculation",
        example: "repeat 4",
      },
    ],
    starterCode: `# CalcLang — Math Mini-Language
let x = 6
print "x = " + x
square x
double x

let total = 0
repeat 4
  let total = total + 5
print "total = " + total`,
    tests: [
      {
        name: "Square and double macros",
        code: `square 5\ndouble 9`,
        expectedOutput: ["25", "18"],
      },
      {
        name: "Arithmetic & loop",
        code: `let sum = 0\nrepeat 3\n  let sum = sum + 4\nprint sum`,
        expectedOutput: ["12"],
      },
    ],
  };
}

/**
 * Intent detection & synthesis handlers
 */

function detectTranslationIntent(prompt) {
  const lower = prompt.toLowerCase();
  const wantsTranslate =
    /\b(translate|convert|switch|rewrite|make|turn|change)\b/.test(lower) ||
    /\b(keywords?|language|lexicon|lang)\b/.test(lower) ||
    /\bin\s+(spanish|hindi|hinglish|bengali|bangla|french|german|japanese|romaji|emoji)/i.test(prompt);

  if (!wantsTranslate) return null;

  for (const [alias, key] of Object.entries(LEXICON_ALIASES)) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(alias)}(?![\\p{L}\\p{N}])`, "iu");
    if (re.test(prompt)) {
      // Avoid hijacking "make a music language" etc.
      if (/\b(music|beat|cooking|recipe|quiz|story|quest|data|pipeline|smarthome|game|math)\b/i.test(prompt)) {
        continue;
      }
      return LEXICONS[key];
    }
  }
  return null;
}

function applyTranslation(baseIR, lex) {
  const updatedIR = ensureSyntax(baseIR);
  updatedIR.meta.name = lex.metaName;
  updatedIR.meta.commentPrefix = lex.commentPrefix;
  if (updatedIR.meta.syntax.blockStyle === "end_keyword") {
    updatedIR.meta.syntax.endKeyword = lex.endKeyword;
  }
  syncLegacySyntax(updatedIR);

  updatedIR.operators = { ...updatedIR.operators, ...lex.operators };

  const translatedRules = [];
  for (const rule of updatedIR.rules) {
    const nextRule = { ...rule };
    if (lex.patterns[rule.action]) {
      nextRule.pattern = lex.patterns[rule.action];
      nextRule.example = buildExampleForRule(nextRule, lex);
    }
    translatedRules.push(nextRule);
  }
  updatedIR.rules = translatedRules;

  const { sampleProgram, tests } = synthesizeSampleAndTests(updatedIR, lex);
  updatedIR.starterCode = sampleProgram;
  updatedIR.tests = tests;

  return {
    updatedIR,
    sampleProgram,
    explanation: `Translated keywords and operators to ${lex.displayName} (${lex.metaName}) and regenerated the sample program and ${tests.length} passing test(s).`,
  };
}

function detectSyntaxIntent(prompt) {
  const lower = prompt.toLowerCase();

  // Braces
  if (/\b(curly\s*braces?|braces?)\b/.test(lower) || /\{\s*\}/.test(prompt)) {
    return { kind: "blockStyle", blockStyle: "braces" };
  }

  // Explicit end keyword: "use `khatam` to close blocks", "use end keyword done", "close blocks with fin"
  const endMatch = prompt.match(
    /(?:use|with|set)\s+[`"']?([\p{L}\p{N}_]+)[`"']?\s+(?:to\s+close(?:\s+blocks)?|as\s+(?:the\s+)?end\s*keyword|for\s+closing)/iu
  ) || prompt.match(/close\s+blocks?\s+(?:with|using)\s+[`"']?([\p{L}\p{N}_]+)[`"']?/iu)
    || prompt.match(/end\s*keyword\s*(?:to|=|:)?\s*[`"']?([\p{L}\p{N}_]+)[`"']?/iu);
  if (endMatch) {
    return { kind: "blockStyle", blockStyle: "end_keyword", endKeyword: endMatch[1].trim() };
  }
  if (/\buse\s+end\b/.test(lower)) {
    return { kind: "blockStyle", blockStyle: "end_keyword", endKeyword: "end" };
  }

  // Indentation
  if (/\bindent(?:ation|ed)?\b/.test(lower) && /\b(use|switch|change|make|style|blocks?)\b/.test(lower)) {
    return { kind: "blockStyle", blockStyle: "indent" };
  }

  // Section headers
  if (/\bsection\s*headers?\b/.test(lower)) {
    return { kind: "blockStyle", blockStyle: "section_headers" };
  }

  // Arrow pipelines
  if (/\barrow(?:\s*pipelines?|\s*separator)?\b/.test(lower) && /\b(use|switch|change|make|syntax)\b/.test(lower)) {
    return { kind: "separator", statementSeparator: "arrow" };
  }

  // Semicolons
  if (/\bsemicolons?\b/.test(lower) && /\b(use|switch|change|make|syntax|separator)\b/.test(lower)) {
    return { kind: "separator", statementSeparator: "semicolon" };
  }

  return null;
}

function applySyntaxChange(baseIR, intent) {
  const updatedIR = ensureSyntax(baseIR);
  let explanation = "";

  if (intent.kind === "blockStyle") {
    updatedIR.meta.syntax.blockStyle = intent.blockStyle;
    if (intent.blockStyle === "end_keyword") {
      updatedIR.meta.syntax.endKeyword = intent.endKeyword || "end";
      explanation = `Switched block style to "end_keyword" closing with "${updatedIR.meta.syntax.endKeyword}".`;
    } else if (intent.blockStyle === "braces") {
      updatedIR.meta.syntax.openBlockToken = "{";
      updatedIR.meta.syntax.closeBlockToken = "}";
      explanation = `Switched block style to curly braces ({ ... }).`;
    } else if (intent.blockStyle === "indent") {
      explanation = `Switched block style to indentation.`;
    } else {
      explanation = `Switched block style to "${intent.blockStyle}".`;
    }
  } else if (intent.kind === "separator") {
    updatedIR.meta.syntax.statementSeparator = intent.statementSeparator;
    explanation = `Switched statement separator to "${intent.statementSeparator}".`;
  }

  syncLegacySyntax(updatedIR);

  const { sampleProgram, tests } = synthesizeSampleAndTests(updatedIR);
  updatedIR.starterCode = sampleProgram;
  updatedIR.tests = tests;

  return {
    updatedIR,
    sampleProgram,
    explanation: `${explanation} Regenerated sample program and ${tests.length} passing test(s).`,
  };
}

function detectScaffoldingIntent(prompt) {
  const lower = prompt.toLowerCase();
  const wantsNew =
    /\b(make|create|build|scaffold|generate|design|new|turn\s+into|switch\s+to)\b/.test(lower) &&
    /\b(language|lang|dsl|script|mini-language|cooking|recipe|quiz|trivia|music|beat|synth|story|quest|pipeline|data|smarthome|rules?|math|calc|game|canvas|turtle)\b/.test(lower);

  if (!wantsNew) return null;

  if (/\b(cooking|recipe|kitchen|chef)\b/.test(lower)) return "cooking";
  if (/\b(quiz|trivia|exam|flashcard)\b/.test(lower)) return "quiz";
  if (/\b(math|calc|calculator|algebra)\b/.test(lower)) return "math";
  if (/\b(music|beat|synth|drum|song|melody)\b/.test(lower)) return "music";
  if (/\b(story|quest|adventure|narrative|fiction)\b/.test(lower)) return "story";
  if (/\b(pipeline|data|csv|chart|analytics|table)\b/.test(lower)) return "pipeline";
  if (/\b(smarthome|smart\s*home|iot|automation|state\s*machine|rules?)\b/.test(lower)) return "rules";
  if (/\b(game|canvas|draw|turtle|graphics|sprite)\b/.test(lower)) return "game";
  return null;
}

function applyScaffolding(kind) {
  let updatedIR;
  let label;

  switch (kind) {
    case "cooking":
      updatedIR = makeCookingPreset();
      label = "RecipeScript (cooking DSL)";
      break;
    case "quiz":
      updatedIR = makeQuizPreset();
      label = "QuizScript (quiz DSL)";
      break;
    case "math":
      updatedIR = makeMathPreset();
      label = "CalcLang (math DSL)";
      break;
    case "music":
      updatedIR = cloneIR(PRESETS["beat-lang"].ir);
      label = "BeatLang (music DSL)";
      break;
    case "story":
      updatedIR = cloneIR(PRESETS["quest-script"].ir);
      label = "QuestScript (branching story DSL)";
      break;
    case "pipeline":
      updatedIR = cloneIR(PRESETS["flow-data"].ir);
      label = "FlowData (data pipeline DSL)";
      break;
    case "rules":
      updatedIR = cloneIR(PRESETS["smarthome-rules"].ir);
      label = "SmartHome Rules (event/state DSL)";
      break;
    case "game":
    default:
      updatedIR = cloneIR(PRESETS["mini-game-script"].ir);
      label = "Mini Game-Script (2D canvas DSL)";
      break;
  }

  updatedIR = ensureSyntax(updatedIR);
  syncLegacySyntax(updatedIR);

  const sampleProgram = updatedIR.starterCode || "";
  return {
    updatedIR,
    sampleProgram,
    explanation: `Scaffolded ${label} with ${updatedIR.rules.length} rules, starter program, and ${updatedIR.tests?.length || 0} verified test(s).`,
  };
}

function detectAddCommandIntent(prompt) {
  const m =
    prompt.match(
      /add\s+(?:a\s+|an\s+)?(?:new\s+)?(?:command|rule|keyword|action)\s+(?:called|named)\s+[`"']?([\p{L}\p{N}_-]+)[`"']?(?:\s+(.*))?$/iu
    ) ||
    prompt.match(
      /add\s+(?:a\s+|an\s+)?(?:new\s+)?[`"']?([\p{L}\p{N}_-]+)[`"']?\s+(?:command|rule|keyword|action)(?:\s+(.*))?$/iu
    ) ||
    prompt.match(/add\s+(?:a\s+|an\s+)?[`"']([\p{L}\p{N}_-]+)[`"'](?:\s+(.*))?$/iu);

  if (!m) return null;
  const cmdName = m[1].trim();
  if (!cmdName || /^(new|command|rule|keyword|action|the|my|to)$/i.test(cmdName)) return null;
  const rest = (m[2] || "").trim().toLowerCase();
  return { cmdName, descriptionText: rest };
}

function applyAddCommand(baseIR, { cmdName, descriptionText }) {
  const updatedIR = ensureSyntax(baseIR);
  const slug = cmdName.toLowerCase().replace(/[^a-z0-9_-]/g, "") || `cmd-${Date.now()}`;
  const lowerAll = `${cmdName} ${descriptionText}`.toLowerCase();

  let newRule;
  let sampleCall;
  let testCase;

  if (/\b(uppercase|upper|shout|yell|loud|caps)\b/.test(lowerAll)) {
    newRule = {
      id: slug,
      action: "MACRO",
      expandMode: "js",
      pattern: `${cmdName} {expr}`,
      template: "__print(String({expr}).toUpperCase());",
      description: `Print text in UPPERCASE`,
      example: `${cmdName} "hello world"`,
    };
    sampleCall = `${cmdName} "hello world"`;
    testCase = {
      name: `${cmdName} prints uppercase`,
      code: `${cmdName} "hello world"`,
      expectedOutput: ["HELLO WORLD"],
    };
  } else if (/\b(lowercase|lower|whisper|quiet|soft)\b/.test(lowerAll)) {
    newRule = {
      id: slug,
      action: "MACRO",
      expandMode: "js",
      pattern: `${cmdName} {expr}`,
      template: "__print(String({expr}).toLowerCase());",
      description: `Print text in lowercase`,
      example: `${cmdName} "HELLO WORLD"`,
    };
    sampleCall = `${cmdName} "HELLO WORLD"`;
    testCase = {
      name: `${cmdName} prints lowercase`,
      code: `${cmdName} "HELLO WORLD"`,
      expectedOutput: ["hello world"],
    };
  } else if (/\b(reverse|backwards?|flip)\b/.test(lowerAll)) {
    newRule = {
      id: slug,
      action: "MACRO",
      expandMode: "js",
      pattern: `${cmdName} {expr}`,
      template: "__print(String({expr}).split('').reverse().join(''));",
      description: `Print reversed text`,
      example: `${cmdName} "langbuildX"`,
    };
    sampleCall = `${cmdName} "abc"`;
    testCase = {
      name: `${cmdName} reverses text`,
      code: `${cmdName} "abc"`,
      expectedOutput: ["cba"],
    };
  } else if (/\b(double|twice)\b/.test(lowerAll)) {
    newRule = {
      id: slug,
      action: "MACRO",
      expandMode: "js",
      pattern: `${cmdName} {expr}`,
      template: "__print(Number({expr}) * 2);",
      description: `Print twice a number`,
      example: `${cmdName} 21`,
    };
    sampleCall = `${cmdName} 21`;
    testCase = {
      name: `${cmdName} doubles a number`,
      code: `${cmdName} 21`,
      expectedOutput: ["42"],
    };
  } else if (/\b(square|squared)\b/.test(lowerAll)) {
    newRule = {
      id: slug,
      action: "MACRO",
      expandMode: "js",
      pattern: `${cmdName} {expr}`,
      template: "__print(Number({expr}) * Number({expr}));",
      description: `Print a number squared`,
      example: `${cmdName} 6`,
    };
    sampleCall = `${cmdName} 6`;
    testCase = {
      name: `${cmdName} squares a number`,
      code: `${cmdName} 6`,
      expectedOutput: ["36"],
    };
  } else if (/\b(greet|welcome)\b/.test(lowerAll)) {
    newRule = {
      id: slug,
      action: "MACRO",
      expandMode: "js",
      pattern: `${cmdName} {expr}`,
      template: '__print("Hello, " + String({expr}) + "!");',
      description: `Print a friendly greeting`,
      example: `${cmdName} "Builder"`,
    };
    sampleCall = `${cmdName} "Builder"`;
    testCase = {
      name: `${cmdName} greets user`,
      code: `${cmdName} "Builder"`,
      expectedOutput: ["Hello, Builder!"],
    };
  } else {
    newRule = {
      id: slug,
      action: "MACRO",
      expandMode: "js",
      pattern: `${cmdName} {expr}`,
      template: `__print(${JSON.stringify(`[${cmdName}] `)} + String({expr}));`,
      description: `Custom command ${cmdName}`,
      example: `${cmdName} "test"`,
    };
    sampleCall = `${cmdName} "demo"`;
    testCase = {
      name: `${cmdName} custom command works`,
      code: `${cmdName} "demo"`,
      expectedOutput: [`[${cmdName}] demo`],
    };
  }

  const existingIdx = updatedIR.rules.findIndex(
    (r) => r && (r.id === slug || r.pattern.toLowerCase().startsWith(`${cmdName.toLowerCase()} `))
  );
  if (existingIdx >= 0) {
    updatedIR.rules[existingIdx] = newRule;
  } else {
    // Insert at top so more-specific command matches before broad patterns
    updatedIR.rules.unshift(newRule);
  }

  const existingCode = (updatedIR.starterCode || "").trim();
  const sampleProgram = existingCode ? `${existingCode}\n${sampleCall}` : sampleCall;
  updatedIR.starterCode = sampleProgram;

  const tests = Array.isArray(updatedIR.tests) ? [...updatedIR.tests] : [];
  const existingTestIdx = tests.findIndex((t) => t && t.name === testCase.name);
  if (existingTestIdx >= 0) {
    tests[existingTestIdx] = testCase;
  } else {
    tests.push(testCase);
  }
  updatedIR.tests = tests;

  return {
    updatedIR,
    sampleProgram,
    explanation: `Added custom command "${cmdName}" (${newRule.pattern}) with a matching test and updated the sample program.`,
  };
}

function detectRenameIntent(prompt) {
  const patterns = [
    /\b(?:change|rename|replace)\s+[`"']?([\p{L}\p{N}_-]+)[`"']?\s+(?:to|with|into)\s+[`"']?([\p{L}\p{N}_-]+)[`"']?/iu,
    /\bturn\s+[`"']?([\p{L}\p{N}_-]+)[`"']?\s+into\s+[`"']?([\p{L}\p{N}_-]+)[`"']?/iu,
  ];
  for (const re of patterns) {
    const m = prompt.match(re);
    if (m) {
      const oldWord = m[1].trim();
      const newWord = m[2].trim();
      if (oldWord && newWord && oldWord.toLowerCase() !== newWord.toLowerCase()) {
        return { oldWord, newWord };
      }
    }
  }
  return null;
}

function applyRename(baseIR, { oldWord, newWord }) {
  const updatedIR = ensureSyntax(baseIR);
  const caseSensitive = Boolean(updatedIR.meta?.caseSensitive);
  let ruleMatches = 0;
  let opMatches = 0;

  updatedIR.rules = updatedIR.rules.map((rule) => {
    const nextPattern = replaceKeywordInPattern(rule.pattern, oldWord, newWord, caseSensitive);
    if (nextPattern !== rule.pattern) {
      ruleMatches += 1;
      return {
        ...rule,
        pattern: nextPattern,
        example: rule.example
          ? replaceKeywordOutsideStrings(rule.example, oldWord, newWord, caseSensitive)
          : buildExampleForRule({ ...rule, pattern: nextPattern }),
      };
    }
    return rule;
  });

  if (updatedIR.operators && typeof updatedIR.operators === "object") {
    for (const [k, v] of Object.entries(updatedIR.operators)) {
      if (typeof v === "string" && v.toLowerCase() === oldWord.toLowerCase()) {
        updatedIR.operators[k] = newWord;
        opMatches += 1;
      }
    }
  }

  if (ruleMatches === 0 && opMatches === 0) {
    return null;
  }

  const sampleProgram = replaceKeywordOutsideStrings(
    updatedIR.starterCode || "",
    oldWord,
    newWord,
    caseSensitive
  );
  updatedIR.starterCode = sampleProgram;

  if (Array.isArray(updatedIR.tests)) {
    updatedIR.tests = updatedIR.tests.map((t) => ({
      ...t,
      code: replaceKeywordOutsideStrings(t.code || "", oldWord, newWord, caseSensitive),
    }));
  }

  return {
    updatedIR,
    sampleProgram,
    explanation: `Renamed "${oldWord}" to "${newWord}" across ${ruleMatches} rule(s) and ${opMatches} operator(s), preserving {slot} placeholders and syncing sample/tests.`,
  };
}

/**
 * Verify a synthesized IR + sampleProgram through validateIR -> compile -> sandbox -> tests -> diff.
 */
async function verifyProposal({ prevIR, updatedIR, sampleProgram, explanation, onStep }) {
  onStep?.({
    stage: "validating",
    attempt: 1,
    maxRetries: 0,
    message: "Validating IR schema and compiling sample program…",
  });

  const schemaCheck = validateIR(updatedIR);
  if (!schemaCheck.valid) {
    const lastDetails = schemaCheck.errors.map((e) => `Schema error: ${e}`).join("\n");
    onStep?.({ stage: "failed", attempt: 1, maxRetries: 0, message: "IR schema validation failed." });
    return { ok: false, error: "Generated IR failed schema validation.", lastDetails };
  }

  const compiledSample = compile(sampleProgram, updatedIR);
  if (!compiledSample.ok) {
    const err = compiledSample.error;
    const lastDetails = `Sample compile error (line ${err?.line ?? "?"}): ${err?.message ?? "Unknown error"}`;
    onStep?.({ stage: "failed", attempt: 1, maxRetries: 0, message: "Sample program failed to compile." });
    return { ok: false, error: "Generated sample program failed to compile.", lastDetails };
  }

  const tests = Array.isArray(updatedIR.tests) ? updatedIR.tests : [];
  onStep?.({
    stage: "testing",
    attempt: 1,
    maxRetries: 0,
    message: `Running sample program and ${tests.length} test(s)…`,
  });

  const sampleRun = await runInSandboxAsync(compiledSample.code);
  const issues = [];
  if (!sampleRun.ok) {
    const err = sampleRun.error;
    issues.push(`Sample runtime error (line ${err?.line ?? "?"}): ${err?.message ?? "Unknown error"}`);
  }

  let passed = 0;
  const details = [];
  for (const test of tests) {
    const compiledTest = compile(test.code, updatedIR);
    if (!compiledTest.ok) {
      const err = compiledTest.error;
      const msg = `Compile error on line ${err?.line ?? "?"}: ${err?.message ?? "Unknown error"}`;
      issues.push(`Test "${test.name}" failed — ${msg}`);
      details.push({ name: test.name, ok: false, error: msg, actual: [], expected: test.expectedOutput });
      continue;
    }

    const testRun = await runInSandboxAsync(compiledTest.code);
    if (!testRun.ok) {
      const err = testRun.error;
      const msg = `Runtime error on line ${err?.line ?? "?"}: ${err?.message ?? "Unknown error"}`;
      issues.push(`Test "${test.name}" failed — ${msg}`);
      details.push({ name: test.name, ok: false, error: msg, actual: testRun.output, expected: test.expectedOutput });
      continue;
    }

    if (outputsMatch(testRun.output, test.expectedOutput)) {
      passed += 1;
      details.push({ name: test.name, ok: true, error: null, actual: testRun.output, expected: test.expectedOutput });
    } else {
      const msg = `expected ${JSON.stringify(test.expectedOutput)}, got ${JSON.stringify(testRun.output)}`;
      issues.push(`Test "${test.name}" failed — ${msg}`);
      details.push({ name: test.name, ok: false, error: msg, actual: testRun.output, expected: test.expectedOutput });
    }
  }

  if (issues.length > 0) {
    const lastDetails = issues.join("\n");
    onStep?.({ stage: "failed", attempt: 1, maxRetries: 0, message: "Verification failed." });
    return {
      ok: false,
      error: "Synthesized language update did not pass all verification checks.",
      lastDetails,
    };
  }

  onStep?.({
    stage: "ready",
    attempt: 1,
    maxRetries: 0,
    message: "Verified and ready!",
  });

  return {
    ok: true,
    attempt: 1,
    explanation,
    updatedIR,
    sampleProgram,
    diff: computeRuleDiff(prevIR, updatedIR),
    testResults: { passed, total: tests.length, details },
    sampleRun,
  };
}

/**
 * Tier 0 Built-In Instant Auto-AI ("langbuildX Auto").
 * Returns the exact same result shape as runArchitectAgent().
 */
export async function runBuiltinAutoAI({ prompt, currentIR, onStep } = {}) {
  const cleanPrompt = String(prompt ?? "").trim();
  if (!cleanPrompt) {
    return {
      ok: false,
      error: "Describe the language change you want (e.g., \"Translate to Spanish\", \"Use curly braces\", \"Add a shout command that prints uppercase\").",
      lastDetails: "",
    };
  }

  const prevIR = currentIR ? cloneIR(currentIR) : cloneIR(PRESETS["english-like"].ir);

  onStep?.({
    stage: "drafting",
    attempt: 1,
    maxRetries: 0,
    message: "Auto-AI synthesizing language update locally…",
  });

  let proposal = null;

  // 1. Add custom command (check before generic rename/scaffolding)
  const addCmd = detectAddCommandIntent(cleanPrompt);
  if (addCmd) {
    proposal = applyAddCommand(prevIR, addCmd);
  }

  // 2. Rename existing keyword
  if (!proposal) {
    const rename = detectRenameIntent(cleanPrompt);
    if (rename) {
      proposal = applyRename(prevIR, rename);
    }
  }

  // 3. Syntax style switching
  if (!proposal) {
    const syntaxIntent = detectSyntaxIntent(cleanPrompt);
    if (syntaxIntent) {
      proposal = applySyntaxChange(prevIR, syntaxIntent);
    }
  }

  // 4. Multilingual lexicon translation
  if (!proposal) {
    const lex = detectTranslationIntent(cleanPrompt);
    if (lex) {
      proposal = applyTranslation(prevIR, lex);
    }
  }

  // 5. Paradigm / new language scaffolding
  if (!proposal) {
    const scaffold = detectScaffoldingIntent(cleanPrompt);
    if (scaffold) {
      proposal = applyScaffolding(scaffold);
    }
  }

  if (!proposal) {
    onStep?.({
      stage: "failed",
      attempt: 1,
      maxRetries: 0,
      message: "Request needs a connected LLM.",
    });
    return {
      ok: false,
      error:
        "Auto-AI (Offline) handles translations (Spanish, Hindi, Hinglish, Bengali, French, German, Japanese, Emoji), syntax styles (braces, end keywords, indent, arrows, semicolons), new language presets (cooking, quiz, math, music, story, pipeline, smarthome, game), adding custom commands (e.g. \"add a command called shout that prints uppercase\"), and renaming keywords (e.g. \"change say to whisper\"). Switch to a Local Server or Custom API for open-ended requests.",
      lastDetails: `Unmatched offline intent: "${cleanPrompt}"`,
    };
  }

  return verifyProposal({
    prevIR,
    updatedIR: proposal.updatedIR,
    sampleProgram: proposal.sampleProgram,
    explanation: proposal.explanation,
    onStep,
  });
}

/**
 * Unicode-aware Levenshtein edit distance.
 */
function levenshtein(a, b) {
  const s = [...String(a)];
  const t = [...String(b)];
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function findUnclosedQuote(line) {
  let active = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (active) {
      if (ch === "\\" && i + 1 < line.length) {
        i += 1;
      } else if (ch === active) {
        active = null;
      }
    } else if (ch === '"' || ch === "'") {
      active = ch;
    }
  }
  return active;
}

/**
 * Smart Auto-Fix for compile errors.
 * Detects:
 * 1. Missing quote on an unclosed string literal
 * 2. Missing block closer in end_keyword / braces mode
 * 3. Closest matching rule keyword typo (Levenshtein distance <= 3)
 * Verifies every candidate compiles cleanly via compile(fixedSource, ir).
 */
export function suggestAutoFix({ source, error, ir } = {}) {
  const rawSource = String(source ?? "").replace(/\r\n/g, "\n");
  if (!ir || !ir.meta || !Array.isArray(ir.rules)) {
    return { ok: false, error: "Active IR is missing or invalid." };
  }

  const lines = rawSource.split("\n");
  const failingLineNum = Math.max(1, Math.min(lines.length || 1, Number(error?.line) || 1));
  const originalLine = lines[failingLineNum - 1] ?? "";
  const errMsg = String(error?.message ?? "");
  const syntax = ir.meta.syntax || {};
  const blockStyle = syntax.blockStyle || ir.meta.blockStyle || "indent";
  const endKeyword = syntax.endKeyword || ir.meta.endKeyword || "end";
  const closeBlockToken = syntax.closeBlockToken || "}";

  // 1. Check unclosed string quote on failing line
  const unclosedQuote = findUnclosedQuote(originalLine);
  if (unclosedQuote) {
    const replacementLine = `${originalLine}${unclosedQuote}`;
    const nextLines = [...lines];
    nextLines[failingLineNum - 1] = replacementLine;
    const fixedSource = nextLines.join("\n");
    if (compile(fixedSource, ir).ok) {
      return {
        ok: true,
        explanation: `Added missing closing quote (${unclosedQuote}) on line ${failingLineNum}.`,
        fixedSource,
        fixedLine: failingLineNum,
        originalLine,
        replacementLine,
      };
    }
  }

  // 2. Check missing block closer in end_keyword / braces mode
  if (blockStyle === "end_keyword" || blockStyle === "braces") {
    const closer = blockStyle === "braces" ? closeBlockToken : endKeyword;
    const countMatch = errMsg.match(/(\d+)\s+block\(s\)/i);
    const needed = countMatch ? Number(countMatch[1]) : 1;
    const tryCounts = [needed, 1, 2, 3].filter((v, idx, arr) => v > 0 && arr.indexOf(v) === idx);
    for (const count of tryCounts) {
      const additions = Array.from({ length: count }, () => closer);
      const fixedSource = `${rawSource.replace(/\s+$/, "")}\n${additions.join("\n")}`;
      if (compile(fixedSource, ir).ok) {
        return {
          ok: true,
          explanation: `Appended ${count} missing "${closer}" closer(s) at the end of the program.`,
          fixedSource,
          fixedLine: lines.length + 1,
          originalLine: lines[lines.length - 1] ?? "",
          replacementLine: additions.join("\n"),
        };
      }
    }
  }

  // 3. Check closest matching rule keyword typo (Levenshtein distance <= 3)
  const leadingMatch = originalLine.match(/^(\s*)(\S+)([\s\S]*)$/);
  if (leadingMatch) {
    const [, indent, firstTok, rest] = leadingMatch;
    const caseSensitive = Boolean(ir.meta.caseSensitive);
    const tokCmp = caseSensitive ? firstTok : firstTok.toLowerCase();

    const candidates = [];
    const seen = new Set();
    for (const rule of ir.rules) {
      if (!rule?.pattern) continue;
      const pFirst = rule.pattern.trim().split(/\s+/)[0];
      if (!pFirst || pFirst.startsWith("{")) continue;
      const pCmp = caseSensitive ? pFirst : pFirst.toLowerCase();
      if (seen.has(pCmp)) continue;
      seen.add(pCmp);
      const dist = levenshtein(tokCmp, pCmp);
      if (dist > 0 && dist <= 3) {
        candidates.push({ keyword: pFirst, dist });
      }
    }

    candidates.sort((a, b) => a.dist - b.dist);

    for (const cand of candidates) {
      const replacementLine = `${indent}${cand.keyword}${rest}`;
      const nextLines = [...lines];
      nextLines[failingLineNum - 1] = replacementLine;
      const fixedSource = nextLines.join("\n");
      if (compile(fixedSource, ir).ok) {
        return {
          ok: true,
          explanation: `Fixed typo "${firstTok}" → "${cand.keyword}" on line ${failingLineNum}.`,
          fixedSource,
          fixedLine: failingLineNum,
          originalLine,
          replacementLine,
        };
      }
    }
  }

  return {
    ok: false,
    error: "No automatic fix produced a cleanly compiling program.",
  };
}
