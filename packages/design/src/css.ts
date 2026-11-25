// Inline styles and URLs: what an artboard's `style` and `src` may hold (contracts/design.md,
// "What an artboard may hold"). Each declaration is checked on its own.
import { isAssetName } from "./limits.js";

/**
 * The properties a declaration may set: layout, box, flex, grid, position, typography, color,
 * background, border, radius, shadow, opacity, transform, filter, overflow, object-fit, z-index,
 * visibility, text and list properties.
 */
export const ALLOWED_PROPERTIES: ReadonlySet<string> = new Set([
  // Layout and box.
  "display", "box-sizing", "width", "height", "min-width", "min-height", "max-width", "max-height", "aspect-ratio",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "margin-block", "margin-block-start", "margin-block-end", "margin-inline", "margin-inline-start", "margin-inline-end",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "padding-block", "padding-block-start", "padding-block-end", "padding-inline", "padding-inline-start", "padding-inline-end",
  // Flex.
  "flex", "flex-direction", "flex-wrap", "flex-flow", "flex-grow", "flex-shrink", "flex-basis", "order",
  "justify-content", "justify-items", "justify-self", "align-items", "align-content", "align-self",
  "place-content", "place-items", "place-self", "gap", "row-gap", "column-gap",
  // Grid.
  "grid", "grid-template", "grid-template-columns", "grid-template-rows", "grid-template-areas",
  "grid-auto-columns", "grid-auto-rows", "grid-auto-flow", "grid-area",
  "grid-column", "grid-column-start", "grid-column-end", "grid-row", "grid-row-start", "grid-row-end",
  // Position.
  "position", "top", "right", "bottom", "left", "inset", "inset-block", "inset-inline", "z-index",
  // Typography and text.
  "font", "font-family", "font-size", "font-weight", "font-style", "font-variant", "font-variant-numeric",
  "font-stretch", "font-feature-settings", "font-kerning", "font-optical-sizing",
  "line-height", "letter-spacing", "word-spacing", "text-align", "text-transform", "text-indent", "text-overflow",
  "text-decoration", "text-decoration-line", "text-decoration-color", "text-decoration-style", "text-decoration-thickness",
  "text-underline-offset", "text-shadow", "text-wrap", "white-space", "word-break", "overflow-wrap", "hyphens",
  "vertical-align", "writing-mode", "line-clamp", "-webkit-line-clamp", "-webkit-box-orient",
  "-webkit-text-stroke", "-webkit-text-stroke-width", "-webkit-text-stroke-color", "-webkit-text-fill-color",
  // Color, also SVG paint.
  "color", "fill", "fill-opacity", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-opacity",
  "stop-color", "stop-opacity",
  // Background.
  "background", "background-color", "background-image", "background-size", "background-position",
  "background-position-x", "background-position-y", "background-repeat", "background-clip", "-webkit-background-clip",
  "background-origin", "background-blend-mode",
  // Border, outline and radius.
  "border", "border-width", "border-style", "border-color",
  "border-top", "border-right", "border-bottom", "border-left",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
  "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-collapse", "border-spacing",
  "outline", "outline-width", "outline-style", "outline-color", "outline-offset",
  "border-radius", "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius",
  // Shadow, opacity, transform and filter.
  "box-shadow", "opacity", "transform", "transform-origin", "rotate", "scale", "translate", "filter", "backdrop-filter",
  // Overflow, fit and visibility.
  "overflow", "overflow-x", "overflow-y", "object-fit", "object-position", "visibility",
  // Lists and tables.
  "list-style", "list-style-type", "list-style-position", "table-layout",
]);

/** `position` may only be one of these. */
const POSITIONS = new Set(["static", "relative", "absolute"]);

/** Held anywhere in a value (spaces and case aside), these drop the declaration. */
const FORBIDDEN_IN_VALUE = ["expression(", "javascript:", "vbscript:", "@import", "image-set(", "element(", "src(", "/*", "*/", "<", ">"];

/** Why a declaration was dropped: the property, or the URL that broke the URL rule. */
export type DeclarationResult =
  | { ok: true; property: string; value: string }
  | { ok: false; what: "style" | "url"; name: string };

/** `backgroundColor` → `background-color`, `WebkitTextStroke` → `-webkit-text-stroke`. Custom properties stay as they are. */
export function propertyName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.startsWith("--")) return trimmed;
  return trimmed.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`).toLowerCase();
}

/**
 * The asset an artboard URL names, as `../assets/<name>`, or null when the URL isn't one:
 * `assets/<name>` is rewritten; anything else (`http:`, `//host`, `data:`, `javascript:`…) is not one.
 */
export function assetUrl(raw: string): string | null {
  let url = raw.trim();
  let rest: string | null = null;
  if (url.startsWith("../assets/")) rest = url.slice("../assets/".length);
  else if (url.startsWith("assets/")) rest = url.slice("assets/".length);
  else if (url.startsWith("./assets/")) rest = url.slice("./assets/".length);
  if (rest === null) return null;
  try {
    url = decodeURIComponent(rest);
  } catch {
    return null;
  }
  return isAssetName(url) ? `../assets/${url}` : null;
}

/** Splits a style attribute into declarations, minding quotes and parentheses. */
export function splitDeclarations(style: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  const take = (end: number) => {
    const text = style.slice(start, end);
    const colon = text.indexOf(":");
    if (colon > 0) {
      const property = text.slice(0, colon).trim();
      const value = text.slice(colon + 1).trim();
      if (property && value) out.push([property, value]);
    }
    start = end + 1;
  };
  for (let i = 0; i < style.length; i++) {
    const char = style[i]!;
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "(") depth++;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === ";" && depth === 0) take(i);
  }
  take(style.length);
  return out;
}

/** The text of each `name(` … `)` in a value (quotes kept), with nested parentheses. */
function functionArguments(value: string, name: string): string[] {
  const args: string[] = [];
  const lower = value.toLowerCase();
  let from = 0;
  for (;;) {
    const at = lower.indexOf(`${name}(`, from);
    if (at < 0) return args;
    // A function name, not the end of a longer one (`image-url(`).
    const before = at > 0 ? lower[at - 1]! : " ";
    let i = at + name.length + 1;
    let depth = 1;
    let quote: string | null = null;
    for (; i < value.length && depth > 0; i++) {
      const char = value[i]!;
      if (quote) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'") quote = char;
      else if (char === "(") depth++;
      else if (char === ")") depth--;
    }
    if (!/[a-z0-9_-]/.test(before)) args.push(value.slice(at + name.length + 1, depth === 0 ? i - 1 : i));
    from = at + name.length + 1;
  }
}

const unquote = (text: string) => {
  const trimmed = text.trim();
  return /^(["']).*\1$/s.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
};

/** A CSS string in double quotes, written in single quotes when it can be, so a style attribute reads cleanly. */
function singleQuoted(value: string): string {
  return value.replace(/"([^"']*)"/g, "'$1'");
}

/**
 * Checks one declaration. On success, the property (kebab-case) and the value to keep, with
 * `url(assets/x)` rewritten to `url('../assets/x')` and `!important` left out.
 */
export function checkDeclaration(rawProperty: string, rawValue: string): DeclarationResult {
  const property = propertyName(rawProperty);
  const name = property || rawProperty;
  if (property.startsWith("--")) return { ok: false, what: "style", name };
  if (!ALLOWED_PROPERTIES.has(property)) return { ok: false, what: "style", name };
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(rawValue)) return { ok: false, what: "style", name };
  let value = rawValue.replace(/[\t\n\r\f]+/g, " ").trim().replace(/\s*!\s*important\s*$/i, "").trim();
  if (!value) return { ok: false, what: "style", name };
  if (value.includes("\\")) return { ok: false, what: "style", name };
  const squeezed = value.toLowerCase().replace(/\s+/g, "");
  if (FORBIDDEN_IN_VALUE.some((text) => squeezed.includes(text))) return { ok: false, what: "style", name };
  // var() may only name --brand-* variables.
  for (const args of functionArguments(value, "var")) {
    const variable = args.split(",")[0]!.trim();
    if (!/^--brand-[a-z0-9-]+$/i.test(variable)) return { ok: false, what: "style", name };
  }
  // Every url() must name an asset.
  const urls = functionArguments(value, "url");
  if (squeezed.split("url(").length - 1 !== urls.length) return { ok: false, what: "style", name };
  for (const args of urls) {
    const asset = assetUrl(unquote(args));
    if (!asset) return { ok: false, what: "url", name: unquote(args).slice(0, 200) || "url()" };
  }
  if (urls.length) {
    value = value.replace(/url\(((?:[^()"']|"[^"]*"|'[^']*')*)\)/gi, (whole, args: string) => {
      const asset = assetUrl(unquote(args));
      return asset ? `url('${asset}')` : whole;
    });
  }
  if (property === "position" && !POSITIONS.has(value.toLowerCase())) return { ok: false, what: "style", name };
  return { ok: true, property, value: singleQuoted(value) };
}

/** Declarations as a style attribute: `prop: value;`, in their own order. */
export function serializeStyles(styles: Record<string, string>): string {
  return Object.entries(styles)
    .map(([property, value]) => `${property}: ${value};`)
    .join(" ");
}

/** A px length (`1080px`, `0`) as a number, or null. */
export function pxValue(value: string | undefined): number | null {
  if (value === undefined) return null;
  const match = /^(-?\d+(?:\.\d+)?)(px)?$/.exec(value.trim());
  if (!match || (!match[2] && match[1] !== "0")) return null;
  return Number(match[1]);
}
