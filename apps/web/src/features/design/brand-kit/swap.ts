import { fontStack, type BrandKit, type BrandWarning, type DesignOp } from "@otterflo/design";
import { colorsIn, normalizeColor } from "./colors";

/*
 * Brand warnings on the canvas (W107, "Checks in the canvas"): what each chip says ("Off-brand
 * font · use Fraunces?") and what its Swap changes. A warning's `suggestion` is a
 * `var(--brand-…)`; Swap writes it in place of the off-brand value, with one `styles` operation.
 * Checks warn and never block, so a warning Swap can't fix just has no Swap.
 */

/** The element a warning points at, as the parsed artboard holds it. */
export interface WarnedElement {
  styles: Record<string, string>;
  attrs?: Record<string, string>;
}

const VARIABLE = /^var\(\s*--brand-([a-z0-9-]+)\s*(?:,[^)]*)?\)$/i;
const ROLES = new Set(["primary", "accent", "text", "background", "muted"]);

/** The kit name a suggestion stands for: "Indigo 600", "Fraunces". Null when the kit doesn't say. */
export function suggestionName(suggestion: string, kit: BrandKit | null): string | null {
  const name = VARIABLE.exec(suggestion.trim())?.[1]?.toLowerCase();
  if (!name || !kit) return null;
  if (name.startsWith("color-")) {
    const id = name.slice("color-".length);
    return kit.colors.find((color) => color.id === id)?.name ?? null;
  }
  if (ROLES.has(name)) return kit.colors.find((color) => color.role === name)?.name ?? null;
  if (name.startsWith("font-")) {
    const id = name.slice("font-".length);
    return kit.fonts.find((font) => font.id === id)?.family ?? null;
  }
  if (name.startsWith("radius-")) {
    const id = name.slice("radius-".length);
    return kit.radii.find((radius) => radius.id === id)?.name ?? null;
  }
  return null;
}

/** What a suggestion draws as, outside the kit's stylesheet: a color value or a font stack. */
export function resolveSuggestion(suggestion: string, kit: BrandKit | null): string | null {
  const name = VARIABLE.exec(suggestion.trim())?.[1]?.toLowerCase();
  if (!name || !kit) return null;
  if (name.startsWith("color-")) return kit.colors.find((color) => color.id === name.slice("color-".length))?.value ?? null;
  if (ROLES.has(name)) return kit.colors.find((color) => color.role === name)?.value ?? null;
  if (name.startsWith("font-")) {
    const font = kit.fonts.find((candidate) => candidate.id === name.slice("font-".length));
    return font ? fontStack(font.family) : null;
  }
  return null;
}

/** The chip's words: "Off-brand font · use Fraunces?", "Off-brand color · use Indigo 600?". */
export function warningLabel(warning: BrandWarning, kit: BrandKit | null): string {
  const what = warning.kind === "off-brand-font" ? "Off-brand font" : "Off-brand color";
  const instead = suggestionName(warning.suggestion, kit);
  return instead ? `${what} · use ${instead}?` : what;
}

/** SVG paint attributes a style of the same name overrides. */
const PAINT_ATTRIBUTES = ["fill", "stroke", "stop-color"];

/**
 * The styles Swap sets: each place the off-brand value is written gets the suggestion instead.
 * A color in an SVG paint attribute is overridden by a style of the same name. Null when there
 * is nothing to swap (the value isn't on the element any more).
 */
export function swapStyles(element: WarnedElement, warning: BrandWarning): Record<string, string> | null {
  const patch: Record<string, string> = {};
  if (warning.kind === "off-brand-font") {
    // An SVG text's font-family attribute is overridden by the style.
    const family = element.styles["font-family"] ?? element.attrs?.["font-family"];
    if (family !== undefined && family.trim() !== warning.suggestion.trim()) patch["font-family"] = warning.suggestion;
    return Object.keys(patch).length > 0 ? patch : null;
  }

  const target = normalizeColor(warning.value);
  // A named color (`red`) is swapped where it is written as a word.
  const named = /^[a-z]+$/i.test(warning.value.trim()) ? new RegExp(`(^|[^\\w#-])${warning.value.trim()}(?![\\w-])`, "gi") : null;
  if (!target && !named) return null;
  for (const [property, value] of Object.entries(element.styles)) {
    let next = value;
    if (target) {
      for (const written of colorsIn(value)) {
        if (normalizeColor(written) === target) next = next.split(written).join(warning.suggestion);
      }
    }
    if (named) next = next.replace(named, (_whole, before: string) => `${before}${warning.suggestion}`);
    if (next !== value) patch[property] = next;
  }
  for (const attribute of PAINT_ATTRIBUTES) {
    const value = element.attrs?.[attribute];
    const same = target ? normalizeColor(value ?? "") === target : value?.trim().toLowerCase() === warning.value.trim().toLowerCase();
    if (value && !(attribute in element.styles) && same) patch[attribute] = warning.suggestion;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Swap as the operation `api.apply` takes, or null when there is nothing to swap. */
export function swapOp(element: WarnedElement, warning: BrandWarning): DesignOp | null {
  const styles = swapStyles(element, warning);
  return styles ? { op: "styles", oid: warning.oid, styles } : null;
}

/** A key for a warning, to dismiss it for now: the same value on the same element. */
export function warningKey(artboard: string, warning: BrandWarning): string {
  return `${artboard}:${warning.oid}:${warning.kind}:${warning.value.toLowerCase()}`;
}
