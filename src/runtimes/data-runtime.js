/**
 * langbuildX — Interactive Data & Chart Runtime
 * Renders aggregate stat pills, crisp inline SVG bar charts, and sortable HTML tables.
 * Zero-dependency, offline ES2022 module.
 */

const STYLE_ID = "lbx-data-runtime-style";
const SVG_NS = "http://www.w3.org/2000/svg";

function ensureStyles() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.lbx-data-root {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  color: var(--text-primary, #edf2f7);
  font-family: var(--font-ui, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
}
.lbx-data-agg-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.lbx-data-agg-pill {
  background: var(--bg-panel, #161a22);
  border: 1px solid rgba(110, 168, 254, 0.25);
  border-radius: var(--radius-card, 12px);
  padding: 10px 16px;
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 120px;
}
.lbx-data-agg-label {
  font-size: 0.78rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted, #94a3b8);
}
.lbx-data-agg-val {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 1.1rem;
  font-weight: 700;
  color: var(--accent-blue, #6ea8fe);
}
.lbx-data-card {
  background: var(--bg-panel, #161a22);
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
  border-radius: var(--radius-card, 12px);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.lbx-data-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.lbx-data-card-title {
  margin: 0;
  font-size: 0.94rem;
  font-weight: 600;
  color: var(--text-primary, #edf2f7);
}
.lbx-data-card-meta {
  font-size: 0.75rem;
  color: var(--text-muted, #94a3b8);
  font-family: var(--font-mono, ui-monospace, monospace);
}
.lbx-data-chart-wrap {
  width: 100%;
  overflow-x: auto;
}
.lbx-data-svg {
  width: 100%;
  height: auto;
  display: block;
  min-width: 280px;
}
.lbx-data-bar {
  fill: var(--accent-blue, #6ea8fe);
  transition: fill 140ms ease, opacity 140ms ease;
}
.lbx-data-bar:hover {
  fill: var(--accent-green, #4ade80);
}
.lbx-data-table-wrap {
  width: 100%;
  overflow-x: auto;
  border-radius: var(--radius-ctrl, 8px);
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
}
.lbx-data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.86rem;
}
.lbx-data-table thead {
  background: var(--bg-card, #1d222d);
}
.lbx-data-table th {
  padding: 0;
  border-bottom: 1px solid var(--border-strong, rgba(255, 255, 255, 0.14));
  text-align: left;
  white-space: nowrap;
}
.lbx-data-sort-btn {
  appearance: none;
  background: transparent;
  border: none;
  color: var(--text-primary, #edf2f7);
  font: inherit;
  font-weight: 600;
  font-size: 0.8rem;
  padding: 10px 12px;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  cursor: pointer;
}
.lbx-data-sort-btn:hover {
  color: var(--accent-blue, #6ea8fe);
}
.lbx-data-sort-ind {
  color: var(--accent-blue, #6ea8fe);
  font-size: 0.7rem;
  min-width: 10px;
}
.lbx-data-table td {
  padding: 9px 12px;
  border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.06));
  color: var(--text-primary, #edf2f7);
}
.lbx-data-table tbody tr:last-child td {
  border-bottom: none;
}
.lbx-data-table tbody tr:hover {
  background: rgba(255, 255, 255, 0.03);
}
.lbx-data-num {
  font-family: var(--font-mono, ui-monospace, monospace);
  text-align: right;
}
.lbx-data-empty {
  background: var(--bg-panel, #161a22);
  border: 1px dashed var(--border-strong, rgba(255, 255, 255, 0.16));
  border-radius: var(--radius-card, 12px);
  padding: 28px 20px;
  text-align: center;
  color: var(--text-muted, #94a3b8);
}
.lbx-data-empty strong {
  display: block;
  color: var(--text-primary, #edf2f7);
  margin-bottom: 6px;
}
`;
  document.head.appendChild(style);
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function formatNum(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? "");
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
}

function truncateLabel(text, maxLen = 14) {
  const s = String(text ?? "");
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function findTable(tableMap, tables, tableName) {
  if (tableName && tableMap.has(tableName)) return tableMap.get(tableName);
  return tables[0] || null;
}

function inferNumericKey(table, preferred) {
  if (preferred) return preferred;
  const cols = Array.isArray(table?.columns) ? table.columns : [];
  const rows = Array.isArray(table?.rows) ? table.rows : [];
  for (const col of cols) {
    if (rows.some((r) => Number.isFinite(Number(r?.[col])))) return col;
  }
  return cols[cols.length - 1] || "";
}

function inferLabelKey(table, preferred, yKey) {
  if (preferred) return preferred;
  const cols = Array.isArray(table?.columns) ? table.columns : [];
  return cols.find((c) => c !== yKey) || cols[0] || "";
}

function renderBarChart(view, table) {
  const card = document.createElement("div");
  card.className = "lbx-data-card";

  const rows = Array.isArray(table?.rows) ? table.rows : [];
  const yKey = inferNumericKey(table, view.yKey);
  const xKey = inferLabelKey(table, view.xKey, yKey);

  const header = document.createElement("div");
  header.className = "lbx-data-card-header";
  const title = document.createElement("h4");
  title.className = "lbx-data-card-title";
  title.textContent = view.title || `${yKey || "Value"} by ${xKey || "Item"}`;
  const meta = document.createElement("span");
  meta.className = "lbx-data-card-meta";
  meta.textContent = `${rows.length} bar${rows.length === 1 ? "" : "s"}`;
  header.append(title, meta);
  card.appendChild(header);

  if (rows.length === 0) {
    const empty = document.createElement("div");
    empty.className = "lbx-data-card-meta";
    empty.textContent = "No rows available for this chart.";
    card.appendChild(empty);
    return card;
  }

  const width = 620;
  const height = 250;
  const pad = { top: 28, right: 20, bottom: 44, left: 52 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const values = rows.map((r) => {
    const v = Number(r?.[yKey]);
    return Number.isFinite(v) ? v : 0;
  });
  const maxVal = Math.max(1, ...values);

  const wrap = document.createElement("div");
  wrap.className = "lbx-data-chart-wrap";

  const svg = svgEl("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": title.textContent,
    class: "lbx-data-svg"
  });

  // Grid lines & Y ticks
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const ratio = i / ticks;
    const y = pad.top + plotH - ratio * plotH;
    const tickVal = maxVal * ratio;

    svg.appendChild(
      svgEl("line", {
        x1: pad.left,
        y1: y,
        x2: width - pad.right,
        y2: y,
        stroke: "rgba(255,255,255,0.08)",
        "stroke-width": 1
      })
    );

    const lbl = svgEl("text", {
      x: pad.left - 8,
      y: y + 4,
      "text-anchor": "end",
      fill: "#94a3b8",
      "font-size": 11,
      "font-family": "ui-monospace, monospace"
    });
    lbl.textContent = formatNum(tickVal);
    svg.appendChild(lbl);
  }

  // Axis baseline
  svg.appendChild(
    svgEl("line", {
      x1: pad.left,
      y1: pad.top + plotH,
      x2: width - pad.right,
      y2: pad.top + plotH,
      stroke: "rgba(255,255,255,0.22)",
      "stroke-width": 1.2
    })
  );

  const slotW = plotW / rows.length;
  const barW = Math.min(64, Math.max(12, slotW * 0.62));

  rows.forEach((row, idx) => {
    const rawVal = values[idx];
    const barH = Math.max(0, (rawVal / maxVal) * plotH);
    const x = pad.left + idx * slotW + (slotW - barW) / 2;
    const y = pad.top + plotH - barH;
    const labelText = String(row?.[xKey] ?? idx + 1);

    const g = svgEl("g");
    const rect = svgEl("rect", {
      x,
      y,
      width: barW,
      height: barH,
      rx: Math.min(6, barW / 4),
      class: "lbx-data-bar"
    });
    const tip = svgEl("title");
    tip.textContent = `${labelText}: ${formatNum(rawVal)}`;
    rect.appendChild(tip);
    g.appendChild(rect);

    const valLabel = svgEl("text", {
      x: x + barW / 2,
      y: Math.max(12, y - 6),
      "text-anchor": "middle",
      fill: "#edf2f7",
      "font-size": 11,
      "font-weight": 600,
      "font-family": "ui-monospace, monospace"
    });
    valLabel.textContent = formatNum(rawVal);
    g.appendChild(valLabel);

    const xLabel = svgEl("text", {
      x: x + barW / 2,
      y: pad.top + plotH + 18,
      "text-anchor": "middle",
      fill: "#94a3b8",
      "font-size": 11
    });
    xLabel.textContent = truncateLabel(labelText, rows.length > 8 ? 8 : 14);
    const xTip = svgEl("title");
    xTip.textContent = labelText;
    xLabel.appendChild(xTip);
    g.appendChild(xLabel);

    svg.appendChild(g);
  });

  wrap.appendChild(svg);
  card.appendChild(wrap);
  return card;
}

function renderInteractiveTable(view, table, isDestroyed) {
  const card = document.createElement("div");
  card.className = "lbx-data-card";

  const cols =
    Array.isArray(table?.columns) && table.columns.length > 0
      ? table.columns
      : table?.rows?.[0]
        ? Object.keys(table.rows[0])
        : [];
  const baseRows = Array.isArray(table?.rows) ? table.rows.slice() : [];

  const header = document.createElement("div");
  header.className = "lbx-data-card-header";
  const title = document.createElement("h4");
  title.className = "lbx-data-card-title";
  title.textContent = view.title || table?.name || "Data Table";
  const meta = document.createElement("span");
  meta.className = "lbx-data-card-meta";
  meta.textContent = `${baseRows.length} row${baseRows.length === 1 ? "" : "s"}`;
  header.append(title, meta);
  card.appendChild(header);

  const tableWrap = document.createElement("div");
  tableWrap.className = "lbx-data-table-wrap";
  card.appendChild(tableWrap);

  let sortKey = null;
  let sortDir = "asc";

  function drawTable() {
    if (isDestroyed()) return;
    tableWrap.innerHTML = "";

    const tbl = document.createElement("table");
    tbl.className = "lbx-data-table";

    const thead = document.createElement("thead");
    const trHead = document.createElement("tr");
    for (const col of cols) {
      const th = document.createElement("th");
      th.scope = "col";
      if (sortKey === col) {
        th.setAttribute("aria-sort", sortDir === "asc" ? "ascending" : "descending");
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lbx-data-sort-btn";

      const labelSpan = document.createElement("span");
      labelSpan.textContent = col;

      const indSpan = document.createElement("span");
      indSpan.className = "lbx-data-sort-ind";
      indSpan.textContent = sortKey === col ? (sortDir === "asc" ? "▲" : "▼") : "";

      btn.append(labelSpan, indSpan);
      btn.addEventListener("click", () => {
        if (sortKey === col) {
          sortDir = sortDir === "asc" ? "desc" : "asc";
        } else {
          sortKey = col;
          sortDir = "asc";
        }
        drawTable();
      });

      th.appendChild(btn);
      trHead.appendChild(th);
    }
    thead.appendChild(trHead);
    tbl.appendChild(thead);

    const rowsToRender = baseRows.slice();
    if (sortKey) {
      const factor = sortDir === "asc" ? 1 : -1;
      rowsToRender.sort((a, b) => {
        const av = a?.[sortKey];
        const bv = b?.[sortKey];
        const an = Number(av);
        const bn = Number(bv);
        if (Number.isFinite(an) && Number.isFinite(bn)) {
          return (an - bn) * factor;
        }
        return String(av ?? "").localeCompare(String(bv ?? "")) * factor;
      });
    }

    const tbody = document.createElement("tbody");
    for (const row of rowsToRender) {
      const tr = document.createElement("tr");
      for (const col of cols) {
        const td = document.createElement("td");
        const val = row?.[col];
        if (typeof val === "number" || (typeof val === "string" && val.trim() !== "" && Number.isFinite(Number(val)))) {
          td.className = "lbx-data-num";
          td.textContent = String(val);
        } else {
          td.textContent = val === undefined || val === null ? "" : String(val);
        }
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    tableWrap.appendChild(tbl);
  }

  drawTable();
  return card;
}

/**
 * Mount an interactive data dashboard inside containerEl.
 *
 * @param {HTMLElement} containerEl
 * @param {object} dataArtifact
 * @returns {{ destroy: () => void }}
 */
export function mountDataRuntime(containerEl, dataArtifact) {
  if (!containerEl) return { destroy() {} };
  ensureStyles();

  let destroyed = false;
  containerEl.innerHTML = "";

  const root = document.createElement("div");
  root.className = "lbx-data-root";
  containerEl.appendChild(root);

  const tables = Array.isArray(dataArtifact?.tables) ? dataArtifact.tables : [];
  const views = Array.isArray(dataArtifact?.views) ? dataArtifact.views : [];

  if (views.length === 0 && tables.length === 0) {
    const empty = document.createElement("div");
    empty.className = "lbx-data-empty";
    const strong = document.createElement("strong");
    strong.textContent = "No data views yet";
    const p = document.createElement("span");
    p.textContent = "Load a table and add a table, bar chart, or aggregate command, then click Run.";
    empty.append(strong, p);
    root.appendChild(empty);
    return {
      destroy() {
        destroyed = true;
        containerEl.innerHTML = "";
      }
    };
  }

  const tableMap = new Map();
  for (const t of tables) {
    if (t && t.name) tableMap.set(t.name, t);
  }

  // Group aggregate stat pills at the top
  const aggregates = views.filter((v) => v && v.type === "aggregate");
  if (aggregates.length > 0) {
    const aggRow = document.createElement("div");
    aggRow.className = "lbx-data-agg-row";
    for (const agg of aggregates) {
      const pill = document.createElement("div");
      pill.className = "lbx-data-agg-pill";

      const label = document.createElement("span");
      label.className = "lbx-data-agg-label";
      label.textContent = agg.title || `${agg.aggOp || "Value"}:`;

      const val = document.createElement("span");
      val.className = "lbx-data-agg-val";
      val.textContent = formatNum(agg.value);

      pill.append(label, val);
      aggRow.appendChild(pill);
    }
    root.appendChild(aggRow);
  }

  // Render bar charts & tables in declared order
  let renderedNonAgg = 0;
  for (const view of views) {
    if (!view || view.type === "aggregate") continue;
    const table = findTable(tableMap, tables, view.tableName);
    if (view.type === "bar_chart") {
      root.appendChild(renderBarChart(view, table));
      renderedNonAgg++;
    } else if (view.type === "table") {
      root.appendChild(renderInteractiveTable(view, table, () => destroyed));
      renderedNonAgg++;
    }
  }

  // Fallback: if tables exist but no table/chart view was emitted, show tables
  if (renderedNonAgg === 0 && tables.length > 0) {
    for (const t of tables) {
      root.appendChild(
        renderInteractiveTable({ type: "table", title: t.name, tableName: t.name }, t, () => destroyed)
      );
    }
  }

  return {
    destroy() {
      destroyed = true;
      containerEl.innerHTML = "";
    }
  };
}
