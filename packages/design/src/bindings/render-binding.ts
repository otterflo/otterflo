// Live data as HTML (contracts/design.md, "Live data"): a binding's shape drawn with inline styles
// and brand variables, so the canvas, screenshots and exports look the same. What it draws fits
// what an artboard may hold, so it survives sanitizeArtboard everywhere it is shown.
//
// Sizes are in em of the bound element, so the font size a designer gives the element scales the
// whole chart. Colors are the brand's primary and the element's own text color.
import type { Binding, BindingFormat, BindingResult } from "../types.js";

/** Rows drawn at most, per shape. The data endpoint sends up to 200. */
export const MAX_BARS = 24;
export const MAX_TABLE_ROWS = 50;
export const MAX_LINE_POINTS = 200;

/** The text of a masked or hidden value, as the masks write it. */
export const MASK_DOTS = "••••";

type Row = Record<string, unknown>;
type State = "placeholder" | "hidden" | "error";

const CHIP_TEXT: Record<State | "masked", string> = {
  placeholder: "Live data",
  masked: "Hidden for you",
  hidden: "Hidden for you",
  error: "Couldn't load",
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

const style = (declarations: Record<string, string | number>) =>
  Object.entries(declarations)
    .map(([property, value]) => `${property}: ${value};`)
    .join(" ");

const NUMERIC = /^\s*-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i;

/** A value as a number, when it is one (Postgres prints `numeric` as text). */
export function numberOf(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && NUMERIC.test(value)) return Number(value);
  return null;
}

/** A value as the binding's format writes it. Text that isn't a number (a masked value) stays as it is. */
export function formatValue(value: unknown, format?: BindingFormat): string {
  if (value === null || value === undefined) return "—";
  const number = numberOf(value);
  if (number === null) return typeof value === "object" ? JSON.stringify(value) : String(value);
  const options: Intl.NumberFormatOptions = {};
  const kind = format?.style ?? "number";
  if (kind === "currency") {
    options.style = "currency";
    options.currency = /^[A-Za-z]{3}$/.test(format?.currency ?? "") ? format!.currency!.toUpperCase() : "USD";
  } else if (kind === "percent") {
    options.style = "percent";
  }
  if (format?.compact) options.notation = "compact";
  const digits = format?.digits;
  if (digits !== undefined && Number.isInteger(digits) && digits >= 0 && digits <= 6) {
    options.minimumFractionDigits = digits;
    options.maximumFractionDigits = digits;
  } else if (kind === "percent") {
    options.maximumFractionDigits = 1;
  } else if (format?.compact) {
    // $1.84M
    options.maximumFractionDigits = 2;
  } else if (kind === "currency") {
    // $210,000, but $12.50
    const whole = Math.abs(number) >= 1000;
    options.minimumFractionDigits = whole ? 0 : 2;
    options.maximumFractionDigits = whole ? 0 : 2;
  } else {
    options.maximumFractionDigits = 2;
  }
  try {
    return new Intl.NumberFormat("en-US", options).format(number);
  } catch {
    return String(number);
  }
}

// --- pieces -----------------------------------------------------------------------------------

/** A small rounded square with three dots: the "hidden" mark of the data screens. */
const CHIP_ICON =
  '<svg viewBox="0 0 24 24" width="12" height="12" style="flex-shrink: 0;">' +
  '<path d="M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5z" style="fill: none; stroke: currentColor; stroke-width: 2;"></path>' +
  '<circle cx="8" cy="12" r="1.5" style="fill: currentColor;"></circle>' +
  '<circle cx="12" cy="12" r="1.5" style="fill: currentColor;"></circle>' +
  '<circle cx="16" cy="12" r="1.5" style="fill: currentColor;"></circle>' +
  "</svg>";

/** "Hidden for you", "Live data" or "Couldn't load": fixed in size, so it reads on any artboard. */
function chip(text: string): string {
  return (
    `<span style="${style({
      display: "inline-flex",
      "align-items": "center",
      gap: "5px",
      "flex-shrink": 0,
      padding: "3px 8px",
      "border-radius": "999px",
      border: "1px solid rgba(127, 127, 127, 0.35)",
      "background-color": "rgba(127, 127, 127, 0.12)",
      "font-size": "13px",
      "font-weight": 500,
      "line-height": "16px",
      "letter-spacing": 0,
      "white-space": "nowrap",
    })}">${CHIP_ICON}<span>${escapeHtml(text)}</span></span>`
  );
}

function header(title: string | undefined, chipText: string | null): string {
  if (!title && !chipText) return "";
  return (
    `<div style="${style({ display: "flex", "align-items": "center", "justify-content": "space-between", gap: "0.6em", "min-width": 0 })}">` +
    (title
      ? `<span style="${style({ "font-weight": 700, overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" })}">${escapeHtml(title)}</span>`
      : "<span></span>") +
    (chipText ? chip(chipText) : "") +
    "</div>"
  );
}

const frame = (inner: string, gap = "0.5em") =>
  `<div style="${style({ display: "flex", "flex-direction": "column", gap, width: "100%", height: "100%", "min-width": 0, "box-sizing": "border-box" })}">${inner}</div>`;

const skeleton = (width: string, height = "0.9em") =>
  `<span style="${style({ display: "block", width, height, "border-radius": "0.2em", "background-color": "currentColor", opacity: 0.12 })}"></span>`;

// --- shapes -----------------------------------------------------------------------------------

function valueShape(binding: Binding, rows: Row[], state: State | "ok" | "masked"): string {
  if (state === "ok" || state === "masked") {
    const masked = state === "masked";
    const text = formatValue(rows[0]?.[binding.fields.value], binding.format);
    if (!masked) return `<span style="font-variant-numeric: tabular-nums;">${escapeHtml(text)}</span>`;
    return (
      `<span style="${style({ display: "inline-flex", "align-items": "center", gap: "0.3em", "max-width": "100%" })}">` +
      `<span style="${style({ "letter-spacing": "0.06em", opacity: 0.45 })}">${escapeHtml(rows.length ? text : MASK_DOTS)}</span>${chip(CHIP_TEXT.masked)}</span>`
    );
  }
  return (
    `<span style="${style({ display: "inline-flex", "align-items": "center", gap: "0.3em", "max-width": "100%" })}">` +
    `<span style="${style({ "letter-spacing": "0.06em", opacity: state === "placeholder" ? 0.3 : 0.45 })}">${MASK_DOTS}</span>${chip(CHIP_TEXT[state])}</span>`
  );
}

function barsShape(binding: Binding, rows: Row[], state: State | "ok" | "masked", valueMasked: boolean): string {
  const label = binding.fields.label;
  const shown = rows.slice(0, MAX_BARS);
  const chipText = state === "ok" ? null : state === "masked" ? (valueMasked ? CHIP_TEXT.masked : null) : CHIP_TEXT[state];
  const labelStyle = style({
    flex: "0 0 28%",
    "min-width": 0,
    overflow: "hidden",
    "text-overflow": "ellipsis",
    "white-space": "nowrap",
    "font-size": "0.85em",
    opacity: 0.7,
  });
  const valueStyle = style({ flex: "0 0 auto", "min-width": "3.5em", "font-size": "0.85em", "font-weight": 600, "font-variant-numeric": "tabular-nums" });
  const rowStyle = style({ display: "flex", "align-items": "center", gap: "0.6em", "min-width": 0 });
  const track = (bar: string) => `<span style="${style({ display: "block", flex: "1 1 auto", "min-width": 0, height: "0.9em" })}">${bar}</span>`;

  let body = "";
  if (state === "ok" || state === "masked") {
    const values = shown.map((row) => numberOf(row[binding.fields.value]));
    const most = Math.max(0, ...values.map((value) => Math.abs(value ?? 0)));
    shown.forEach((row, index) => {
      const name = label ? formatValue(row[label]) : String(index + 1);
      const value = values[index] ?? null;
      const bar = valueMasked
        ? `<span style="${style({ display: "block", width: "100%", height: "100%", "border-radius": "0.2em", "background-color": "currentColor", opacity: 0.12 })}"></span>`
        : `<span style="${style({
            display: "block",
            width: `${most > 0 && value !== null ? Math.max(1, Math.round((Math.abs(value) / most) * 1000) / 10) : 0}%`,
            height: "100%",
            "border-radius": "0.2em",
            "background-color": "var(--brand-primary)",
          })}"></span>`;
      const text = valueMasked ? `<span style="letter-spacing: 0.06em; opacity: 0.45;">${escapeHtml(formatValue(row[binding.fields.value]))}</span>` : escapeHtml(formatValue(row[binding.fields.value], binding.format));
      body += `<div style="${rowStyle}"><span style="${labelStyle}">${escapeHtml(name)}</span>${track(bar)}<span style="${valueStyle}">${text}</span></div>`;
    });
    if (!shown.length) body = `<div style="${style({ "font-size": "0.85em", opacity: 0.6 })}">No rows</div>`;
  } else {
    for (const width of ["45%", "80%", "100%", "55%"]) {
      body += `<div style="${rowStyle}"><span style="${labelStyle}">${skeleton("70%", "0.7em")}</span>${track(skeleton(width))}<span style="${valueStyle}"><span style="letter-spacing: 0.06em; opacity: 0.4;">${MASK_DOTS}</span></span></div>`;
    }
  }
  return frame(header(binding.title, chipText) + body);
}

function lineShape(binding: Binding, rows: Row[], state: State | "ok" | "masked", valueMasked: boolean): string {
  const width = 300;
  const height = 100;
  const shown = rows.slice(0, MAX_LINE_POINTS);
  const label = binding.fields.label;
  const values = shown.map((row) => numberOf(row[binding.fields.value]));
  const drawable = (state === "ok" || state === "masked") && !valueMasked && values.some((value) => value !== null);
  const chipText = drawable ? null : state === "ok" ? null : state === "masked" ? CHIP_TEXT.masked : CHIP_TEXT[state as State];
  let points = "";
  if (drawable) {
    const known = values.filter((value): value is number => value !== null);
    const low = Math.min(...known);
    const high = Math.max(...known);
    const span = high - low || 1;
    points = values
      .map((value, index) => {
        if (value === null) return null;
        const x = values.length === 1 ? width / 2 : (index / (values.length - 1)) * width;
        const y = height - 4 - ((value - low) / span) * (height - 8);
        return `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`;
      })
      .filter(Boolean)
      .join(" ");
  } else {
    points = "0,70 60,62 120,66 180,48 240,52 300,34";
  }
  const lineStyle = drawable
    ? style({ fill: "none", stroke: "var(--brand-primary)", "stroke-width": 2.5, "stroke-linejoin": "round", "stroke-linecap": "round" })
    : style({ fill: "none", stroke: "currentColor", "stroke-width": 2.5, "stroke-opacity": 0.15, "stroke-dasharray": "6 6", "stroke-linecap": "round" });
  const last = drawable ? formatValue(shown[shown.length - 1]?.[binding.fields.value], binding.format) : null;
  const top =
    header(binding.title, chipText) +
    (last ? `<span style="${style({ "font-size": "1.4em", "font-weight": 700, "font-variant-numeric": "tabular-nums" })}">${escapeHtml(last)}</span>` : "");
  const svg =
    `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" style="${style({ display: "block", width: "100%", flex: "1 1 auto", "min-height": "3em", overflow: "visible" })}">` +
    `<polyline points="${points}" style="${lineStyle}"></polyline></svg>`;
  const ends =
    drawable && label && shown.length > 1
      ? `<div style="${style({ display: "flex", "justify-content": "space-between", gap: "0.6em", "font-size": "0.75em", opacity: 0.6 })}"><span>${escapeHtml(formatValue(shown[0]![label]))}</span><span>${escapeHtml(formatValue(shown[shown.length - 1]![label]))}</span></div>`
      : "";
  return frame(top + svg + ends);
}

function tableShape(binding: Binding, result: BindingResult | null, rows: Row[], state: State | "ok" | "masked"): string {
  const cell = (align: string) =>
    style({ padding: "0.35em 0.5em", "text-align": align, "border-bottom": "1px solid rgba(127, 127, 127, 0.25)", "white-space": "nowrap", overflow: "hidden", "text-overflow": "ellipsis" });
  const head = (align: string) => `${cell(align)} font-weight: 600; opacity: 0.7;`;
  const tableStyle = style({ width: "100%", "border-collapse": "collapse", "font-size": "0.85em", "font-variant-numeric": "tabular-nums", "table-layout": "auto" });
  const chipText = state === "ok" ? null : state === "masked" ? CHIP_TEXT.masked : CHIP_TEXT[state];
  if ((state === "ok" || state === "masked") && result) {
    const columns = result.columns.map((column) => column.name);
    const shown = rows.slice(0, MAX_TABLE_ROWS);
    const numeric = columns.map((column) => shown.length > 0 && shown.every((row) => row[column] === null || numberOf(row[column]) !== null));
    const thead = `<thead><tr>${columns.map((column, index) => `<th style="${head(numeric[index] ? "right" : "left")}">${escapeHtml(column)}</th>`).join("")}</tr></thead>`;
    const tbody = `<tbody>${shown
      .map(
        (row) =>
          `<tr>${columns
            .map((column, index) => {
              const value = column === binding.fields.value ? formatValue(row[column], binding.format) : formatValue(row[column]);
              return `<td style="${cell(numeric[index] ? "right" : "left")}">${escapeHtml(value)}</td>`;
            })
            .join("")}</tr>`,
      )
      .join("")}</tbody>`;
    return frame(header(binding.title, chipText) + `<table style="${tableStyle}">${thead}${tbody}</table>`);
  }
  const columns = [binding.fields.label, binding.fields.value].filter((column): column is string => !!column);
  const thead = `<thead><tr>${columns.map((column) => `<th style="${head("left")}">${escapeHtml(column)}</th>`).join("")}</tr></thead>`;
  const tbody = `<tbody>${[0, 1, 2]
    .map(() => `<tr>${columns.map(() => `<td style="${cell("left")}">${skeleton("70%", "0.8em")}</td>`).join("")}</tr>`)
    .join("")}</tbody>`;
  return frame(header(binding.title, chipText) + `<table style="${tableStyle}">${thead}${tbody}</table>`);
}

// --- the entry point ----------------------------------------------------------------------------

/**
 * A binding drawn as HTML. With no result (screenshots for agents, or before the data arrives) it
 * draws a placeholder of the same shape and never a value. `hidden` and `error` draw the
 * placeholder with "Hidden for you" or "Couldn't load"; masked values are drawn as the masks
 * wrote them (dots), with "Hidden for you".
 */
export function renderBinding(binding: Binding, result?: BindingResult | null): string {
  const rows = result?.rows ?? [];
  const state: State | "ok" | "masked" = !result ? "placeholder" : result.status;
  const valueColumn = result?.columns.find((column) => column.name === binding.fields.value);
  const valueMasked = state === "masked" && (valueColumn?.access === "masked" || !valueColumn);
  switch (binding.shape) {
    case "value":
      return valueShape(binding, rows, state === "masked" && !valueMasked ? "ok" : state);
    case "bars":
      return barsShape(binding, rows, state, valueMasked);
    case "line":
      return lineShape(binding, rows, state, valueMasked);
    case "table":
      return tableShape(binding, result ?? null, rows, state);
    default:
      return valueShape(binding, rows, "placeholder");
  }
}
