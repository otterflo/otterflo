/*
 * What an artboard's shadow root holds (contracts/design.md, "Showing a design"): the app's own
 * stylesheet (a reset and the kit's variables), then the artboard's sanitized HTML with its
 * `../assets/<name>` swapped for `blob:` URLs. The file never changes: only what is drawn.
 */

/**
 * The renderer's reset (apps/design-renderer, page.ts), so the canvas draws what export draws.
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

/** The whole shadow root: styles, then the artboard. */
export function shadowContent(html: string, css: string): string {
  return `<style>${RESET_CSS}\n${css}</style>${html}`;
}
