// The page one artboard is drawn on. It lives at a made-up origin (`.invalid` never resolves), so
// `../assets/<name>` in an artboard resolves to ORIGIN/assets/<name>, which the renderer serves
// from the call's own bytes. Everything else the page asks for is refused.
import { sanitizeArtboard } from '@otterflo/design';
import { PAGE_SIZES, type PageSetup, type RenderArtboard, type RenderFont } from './request.js';

export const ORIGIN = 'https://design.invalid';
export const artboardUrl = (id: string) => `${ORIGIN}/artboards/${encodeURIComponent(id)}.html`;
export const fontUrl = (index: number) => `${ORIGIN}/fonts/${index}`;
export const ASSET_PREFIX = `${ORIGIN}/assets/`;

/** Sent with the page: no script, and nothing from anywhere but the call's own files. */
export const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  `img-src ${ORIGIN}`,
  `font-src ${ORIGIN}`,
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const RESET = [
  '*, *::before, *::after { box-sizing: border-box; }',
  'html, body { margin: 0; padding: 0; background: transparent; }',
  'body { -webkit-font-smoothing: antialiased; text-rendering: geometricPrecision; }',
  'img, svg { display: block; max-width: none; }',
  '@page { margin: 0; }',
].join('\n');

/**
 * Text safe inside a `<style>` element: `<` becomes the CSS escape `\3c `, so nothing can close
 * the element and start HTML of its own.
 */
export const styleText = (css: string) => css.replace(/</g, '\\3c ');

/**
 * A paged PDF's page box (contracts/documents.md, "The renderer's paged PDFs"), after the call's
 * CSS so it wins: the page's size and margins, and white paper. Made from checked numbers only.
 */
export function pagedCss(page: PageSetup): string {
  const { width, height } = PAGE_SIZES[page.size];
  return `@page { size: ${width}px ${height}px; margin: ${page.margin}px; }\nhtml, body { background: #ffffff; }`;
}

/** `@font-face` rules for the call's fonts, each served at fontUrl(index). */
export function fontFaces(fonts: readonly RenderFont[]): string {
  return fonts
    .map(
      (font, index) =>
        `@font-face { font-family: "${font.family}"; font-weight: ${font.weight}; font-style: ${font.style}; font-display: block; src: url("${fontUrl(index)}"); }`,
    )
    .join('\n');
}

/** The artboard's page: the reset, the fonts, the call's CSS (the brand kit's variables), and the artboard, sanitized again. */
export function pageHtml(artboard: RenderArtboard, css: string, fonts: readonly RenderFont[], page?: PageSetup): string {
  const { html } = sanitizeArtboard(artboard.html);
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8">',
    `<style>${styleText(`${RESET}\n${fontFaces(fonts)}\n${css}${page ? `\n${pagedCss(page)}` : ''}`)}</style>`,
    '</head><body>',
    html,
    '</body></html>',
  ].join('\n');
}
