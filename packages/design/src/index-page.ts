// A design's index.html (contracts/design.md, "Marked by design.json"): every artboard in the
// Artboards panel's order, each at its size with its name, the assets shared, so any browser and
// any agent reading one file see the whole design. Otterflo rewrites it after every change; it is
// never an artboard. Pure: the caller gives the artboards as read (sanitized) and the kit's CSS.
import { escapeHtml } from "./bindings/render-binding.js";
import { sanitizeArtboard } from "./sanitize.js";

export interface IndexArtboard {
  id: string;
  /** Its name in the Artboards panel. */
  name: string | null;
  /** The artboard's HTML as stored; it is sanitized again here. */
  html: string;
  /** In px; null when it hugs its content. */
  width: number | null;
  height: number | null;
}

export interface IndexPageInput {
  /** The design's name, for the page's title. */
  title: string;
  artboards: readonly IndexArtboard[];
  /** The brand kit's variables and fonts (brandCss), with font URLs relative to the design folder. */
  css?: string;
}

/** The first line inside `<head>`: whose file this is. */
export const INDEX_NOTE = "Made by Otterflo: every artboard in artboards/, in order. Otterflo rewrites this file after each change, so edit the artboards instead.";

const PAGE_CSS = [
  "*, *::before, *::after { box-sizing: border-box; }",
  "html, body { margin: 0; padding: 0; }",
  "body { background: #F4F4F6; color: #3F3F46; font: 13px/1.4 system-ui, -apple-system, \"Segoe UI\", sans-serif; -webkit-font-smoothing: antialiased; }",
  "img, svg { display: block; max-width: none; }",
  ".otterflo-board { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 120px; padding: 80px; }",
  ".otterflo-artboard { margin: 0; display: flex; flex-direction: column; gap: 12px; }",
  ".otterflo-artboard > figcaption { display: flex; gap: 8px; align-items: baseline; white-space: nowrap; }",
  ".otterflo-artboard > figcaption > span { color: #A1A1AA; }",
  ".otterflo-artboard > [data-artboard] { flex: none; background: #FFFFFF; }",
].join("\n");

/** Text safe inside `<style>`: nothing in it can close the element. */
const styleText = (css: string) => css.replace(/</g, "\\3c ");

/**
 * An artboard's asset URLs as seen from the design's top: `../assets/logo.svg` (relative to
 * `artboards/`) becomes `assets/logo.svg`. The sanitizer allows no other asset URL.
 */
export function assetsFromTop(html: string): string {
  return html.replace(/(["'(]|&quot;)\.\.\/assets\//g, "$1assets/");
}

const sizeOf = (artboard: IndexArtboard) => (artboard.width !== null ? `${artboard.width} × ${artboard.height ?? "auto"}` : "");

/** The design's index.html. The same input always gives the same text, so an unchanged design isn't written again. */
export function designIndexHtml(input: IndexPageInput): string {
  const boards = input.artboards.map((artboard) => {
    const { html } = sanitizeArtboard(artboard.html, { id: artboard.id });
    const name = escapeHtml(artboard.name?.trim() || "Artboard");
    const size = sizeOf(artboard);
    return [
      `<figure class="otterflo-artboard" id="artboard-${artboard.id}">`,
      `<figcaption>${name}${size ? ` <span>${size}</span>` : ""}</figcaption>`,
      assetsFromTop(html),
      "</figure>",
    ].join("\n");
  });
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta name="generator" content="Otterflo">`,
    `<meta name="description" content="${escapeHtml(INDEX_NOTE)}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(input.title.trim() || "Design")}</title>`,
    `<style>\n${styleText(`${PAGE_CSS}\n${input.css ?? ""}`).trim()}\n</style>`,
    "</head>",
    "<body>",
    `<main class="otterflo-board">`,
    ...boards,
    "</main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
