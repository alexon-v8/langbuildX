/**
 * langbuildX — Declarative Canvas Runtime
 * Zero-dependency, offline ES2022 module.
 */

const DEFAULT_BG = "#0f1115";
const DEFAULT_FG = "#edf2f7";
const DEFAULT_ACCENT = "#6ea8fe";

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Render declarative canvas draw commands onto a 2D <canvas> element.
 * Supports: clear, circle, rect, line, text.
 *
 * @param {HTMLCanvasElement|null} canvasEl
 * @param {Array<object>} commands
 * @returns {{ rendered: number }}
 */
export function renderCanvasCommands(canvasEl, commands) {
  if (!canvasEl || typeof canvasEl.getContext !== "function") {
    return { rendered: 0 };
  }
  const ctx = canvasEl.getContext("2d");
  if (!ctx) return { rendered: 0 };

  const list = Array.isArray(commands) ? commands : [];
  const width = num(canvasEl.width, 320);
  const height = num(canvasEl.height, 240);

  let rendered = 0;
  for (const cmd of list) {
    if (!cmd || typeof cmd !== "object") continue;
    switch (cmd.type) {
      case "clear": {
        ctx.save();
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = cmd.color || DEFAULT_BG;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
        rendered++;
        break;
      }
      case "circle": {
        const x = num(cmd.x, 0);
        const y = num(cmd.y, 0);
        const r = Math.max(0, num(cmd.r, 10));
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = cmd.color || DEFAULT_ACCENT;
        ctx.fill();
        ctx.restore();
        rendered++;
        break;
      }
      case "rect": {
        const x = num(cmd.x, 0);
        const y = num(cmd.y, 0);
        const w = num(cmd.w, 20);
        const h = num(cmd.h, 20);
        ctx.save();
        ctx.fillStyle = cmd.color || DEFAULT_ACCENT;
        ctx.fillRect(x, y, w, h);
        ctx.restore();
        rendered++;
        break;
      }
      case "line": {
        const x1 = num(cmd.x1, 0);
        const y1 = num(cmd.y1, 0);
        const x2 = num(cmd.x2, 0);
        const y2 = num(cmd.y2, 0);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = cmd.color || DEFAULT_FG;
        ctx.lineWidth = Math.max(0.5, num(cmd.width, 2));
        ctx.lineCap = "round";
        ctx.stroke();
        ctx.restore();
        rendered++;
        break;
      }
      case "text": {
        const x = num(cmd.x, 0);
        const y = num(cmd.y, 0);
        const size = Math.max(6, num(cmd.size, 16));
        const text = cmd.text === undefined || cmd.text === null ? "" : String(cmd.text);
        ctx.save();
        ctx.fillStyle = cmd.color || DEFAULT_FG;
        ctx.font = `${size}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
        ctx.textBaseline = "top";
        ctx.fillText(text, x, y);
        ctx.restore();
        rendered++;
        break;
      }
      default:
        break;
    }
  }

  return { rendered };
}
