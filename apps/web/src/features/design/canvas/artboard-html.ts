import type { BuildPhase } from "../activity/build-state";

/*
 * What an artboard's shadow root holds (contracts/design.md, "Showing a design"): the app's own
 * stylesheet (a reset, the halftone build's rules and the kit's variables), then the artboard's
 * sanitized HTML with its `../assets/<name>` swapped for `blob:` URLs. The file never changes: only
 * what is drawn.
 */

/**
 * The renderer's reset (apps/renderer, page.ts), so the canvas draws what export draws.
 * The host is the containing block, at the artboard's corner, as the renderer's page is. The
 * artboard clips what spills over its edges, as an export's frame does.
 */
export const RESET_CSS = `
:host { all: initial; display: block; position: absolute; -webkit-font-smoothing: antialiased; text-rendering: geometricPrecision; }
*, *::before, *::after { box-sizing: border-box; }
img, svg { display: block; max-width: none; }
[data-artboard] { overflow: clip; }
[contenteditable] { outline: none; cursor: text; }
`;

/** The render-time attribute that carries a layer's build phase (activity/build-state.ts). */
export const BUILD_ATTRIBUTE = "data-otterflo-build";
/** The dot mask's radius, a registered length so it animates. Namespaced: a design may use `--r`. */
export const BUILD_RADIUS_PROPERTY = "--otterflo-build-r";

/**
 * The halftone build, on the canvas only: present mode (features/design/present) and exports (the
 * renderer) draw artboards their own way and never get it. A layer the agent is writing shows as
 * a blue dot screen: its own fill, color, borders and shadows give way to dots on a 10px grid,
 * and its children are hidden but keep their room, so nothing moves and measuring still works.
 * Settling, it resolves through a dot mask whose dots grow from nothing until they cover it. The
 * blue is the app's, from `--otterflo-build-ink` on the host. Under reduced motion neither
 * applies: layers simply appear.
 */
export const BUILD_CSS = `
@property ${BUILD_RADIUS_PROPERTY} { syntax: "<length>"; inherits: false; initial-value: 0px; }
@keyframes otterflo-build-settle { from { ${BUILD_RADIUS_PROPERTY}: 0px; } to { ${BUILD_RADIUS_PROPERTY}: 8px; } }
@media (prefers-reduced-motion: no-preference) {
  [${BUILD_ATTRIBUTE}="writing"] {
    background: radial-gradient(circle, color-mix(in srgb, var(--otterflo-build-ink, #1559e8) 75%, transparent) 1.7px, transparent 2.3px) 0 0 / 10px 10px !important;
    -webkit-background-clip: border-box !important;
    background-clip: border-box !important;
    color: transparent !important;
    -webkit-text-fill-color: transparent !important;
    border-color: transparent !important;
    outline-color: transparent !important;
    box-shadow: none !important;
    text-shadow: none !important;
  }
  [${BUILD_ATTRIBUTE}="writing"] *, [${BUILD_ATTRIBUTE}="writing"]::before, [${BUILD_ATTRIBUTE}="writing"]::after { visibility: hidden !important; }
  img[${BUILD_ATTRIBUTE}="writing"] { object-position: -99999px -99999px !important; }
  [${BUILD_ATTRIBUTE}="settling"] {
    -webkit-mask: radial-gradient(circle, #000 var(${BUILD_RADIUS_PROPERTY}), transparent calc(var(${BUILD_RADIUS_PROPERTY}) + 0.7px)) 0 0 / 10px 10px;
    mask: radial-gradient(circle, #000 var(${BUILD_RADIUS_PROPERTY}), transparent calc(var(${BUILD_RADIUS_PROPERTY}) + 0.7px)) 0 0 / 10px 10px;
    animation: otterflo-build-settle 0.75s ease-out both;
  }
}
`;

/**
 * Registers the mask's radius once, for the whole page: an `@property` rule inside a shadow root
 * isn't relied on everywhere, and an unregistered radius wouldn't animate.
 */
export function registerBuildProperty(): void {
  const css = (globalThis as { CSS?: { registerProperty?: (definition: { name: string; syntax: string; inherits: boolean; initialValue: string }) => void } }).CSS;
  if (!css?.registerProperty) return;
  try {
    css.registerProperty({ name: BUILD_RADIUS_PROPERTY, syntax: "<length>", inherits: false, initialValue: "0px" });
  } catch {
    // Already registered.
  }
}

/** What applyBuild needs of a drawn layer. */
export interface BuildTarget {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/**
 * Puts each layer's build phase on the live DOM and takes it off the others: `root` is the
 * artboard's shadow root. Nothing is written to the design.
 */
export function applyBuild(root: { querySelectorAll(selector: string): Iterable<BuildTarget> }, phases: ReadonlyMap<string, BuildPhase>): void {
  for (const element of root.querySelectorAll("[data-oid]")) {
    const phase = phases.get(element.getAttribute("data-oid") ?? "");
    const shown = element.getAttribute(BUILD_ATTRIBUTE);
    if (phase && shown !== phase) element.setAttribute(BUILD_ATTRIBUTE, phase);
    else if (!phase && shown !== null) element.removeAttribute(BUILD_ATTRIBUTE);
  }
}

/** The oids drawn in an artboard's shadow root. */
export function drawnOids(root: { querySelectorAll(selector: string): Iterable<Pick<BuildTarget, "getAttribute">> }): Set<string> {
  const oids = new Set<string>();
  for (const element of root.querySelectorAll("[data-oid]")) {
    const oid = element.getAttribute("data-oid");
    if (oid) oids.add(oid);
  }
  return oids;
}

const ASSET_REF = /\.\.\/assets\/([^"')&<>]+)/g;

function decode(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** Swaps every `../assets/<name>` that has a loaded `blob:` URL for it. */
export function withAssetUrls(html: string, assetUrl: (name: string) => string | undefined): string {
  return html.replace(ASSET_REF, (match, name: string) => assetUrl(decode(name.trim())) ?? match);
}

/** A drawn button is a picture of one: Tab goes past it, to what the app itself has. */
export function keepOutOfTabs(root: { querySelectorAll(selector: string): Iterable<{ tabIndex: number }> }): void {
  for (const button of root.querySelectorAll("button")) button.tabIndex = -1;
}

/** The whole shadow root: styles, then the artboard. */
export function shadowContent(html: string, css: string): string {
  return `<style>${RESET_CSS}\n${BUILD_CSS}\n${css}</style>${html}`;
}
