// The `svg` export (contracts/design.md, "Screenshots and export"): an SVG holding the artboard's
// sanitized HTML in a `foreignObject`, with its assets and fonts inlined as data URLs, so the file
// stands alone. Made without the renderer: the artboard tree is written out as XHTML. Framework-free.
import type { ParsedArtboard, ParsedChild, ParsedNode } from '@otterflo/design';

const XHTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
const VOID = new Set(['img', 'br', 'hr']);

/** Characters XML 1.0 can't hold at all. */
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;
const text = (value: string) => value.replace(NOT_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attribute = (value: string) => text(value).replace(/"/g, '&quot;');

export interface InlineAsset {
  bytes: Buffer;
  mediaType: string;
}

export const dataUrl = (asset: InlineAsset) => `data:${asset.mediaType};base64,${asset.bytes.toString('base64')}`;

/** `../assets/<name>` (as the sanitizer leaves it) as a data URL, or null when the design has no such asset. */
function inlineSrc(value: string, assets: ReadonlyMap<string, InlineAsset>): string | null {
  if (!value.startsWith('../assets/')) return null;
  let name: string;
  try {
    name = decodeURIComponent(value.slice('../assets/'.length));
  } catch {
    return null;
  }
  const asset = assets.get(name);
  return asset ? dataUrl(asset) : null;
}

/** A style value with each `url(../assets/<name>)` inlined; one naming a missing asset is dropped. */
function inlineStyle(value: string, assets: ReadonlyMap<string, InlineAsset>): string | null {
  let missing = false;
  const out = value.replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (whole, _quote: string, url: string) => {
    if (url.startsWith('#')) return whole;
    const inlined = inlineSrc(url.trim(), assets);
    if (!inlined) {
      missing = true;
      return whole;
    }
    return `url("${inlined}")`;
  });
  return missing ? null : out;
}

function styleOf(node: ParsedNode, assets: ReadonlyMap<string, InlineAsset>): string {
  const parts: string[] = [];
  for (const [property, value] of Object.entries(node.styles)) {
    const inlined = value.includes('url(') ? inlineStyle(value, assets) : value;
    if (inlined !== null) parts.push(`${property}: ${inlined};`);
  }
  return parts.join(' ');
}

function element(node: ParsedNode, assets: ReadonlyMap<string, InlineAsset>, inSvg: boolean, root: ParsedArtboard | null): string {
  const svg = inSvg || node.tag === 'svg';
  const attrs: string[] = [];
  const add = (name: string, value: string | null | undefined) => {
    if (value !== null && value !== undefined) attrs.push(`${name}="${attribute(value)}"`);
  };
  if (root) {
    add('xmlns', XHTML);
    add('data-artboard', '');
    add('data-oid', root.id);
    add('data-name', root.name);
  } else {
    add('data-oid', node.oid);
    add('data-name', node.name);
    add('data-bind', node.bind);
  }
  if (node.tag === 'svg' && !inSvg) add('xmlns', SVG);
  for (const name of Object.keys(node.attrs).sort()) {
    const lower = name.toLowerCase();
    if (lower === 'xmlns' || lower.startsWith('xmlns:') || lower === 'style') continue;
    let value = node.attrs[name]!;
    if (node.tag === 'img' && lower === 'src') {
      const inlined = inlineSrc(value, assets);
      if (!inlined) continue;
      value = inlined;
    }
    add(name, value);
  }
  const style = styleOf(node, assets);
  if (style) add('style', style);
  const open = `<${node.tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}`;
  if (VOID.has(node.tag) && !svg) return `${open}/>`;
  const children = node.children.map((child) => child_(child, assets, svg)).join('');
  return children ? `${open}>${children}</${node.tag}>` : `${open}></${node.tag}>`;
}

function child_(child: ParsedChild, assets: ReadonlyMap<string, InlineAsset>, inSvg: boolean): string {
  return child.type === 'text' ? text(child.text) : element(child, assets, inSvg, null);
}

/** CSS inside a CDATA section: `]]>` can't end it early. */
const cdata = (css: string) => `<![CDATA[${css.replace(NOT_XML, '').replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;

const RESET = '*, *::before, *::after { box-sizing: border-box; } foreignObject > div { -webkit-font-smoothing: antialiased; }';

/** The artboard's size in px: its own, or for `height: auto` its min-height, else a square. */
export function artboardSize(tree: ParsedArtboard): { width: number; height: number } {
  const width = tree.width ?? 1080;
  const minHeight = /^(\d+(?:\.\d+)?)px$/.exec(tree.root.styles['min-height'] ?? '');
  return { width, height: tree.height ?? (minHeight ? Math.ceil(Number(minHeight[1])) : width) };
}

/**
 * The SVG of one artboard. `tree` is sanitized (and its bound elements filled with live data);
 * `css` holds the brand kit's variables and its `@font-face` rules with data URLs.
 */
export function artboardSvg(tree: ParsedArtboard, assets: ReadonlyMap<string, InlineAsset>, css: string): string {
  const { width, height } = artboardSize(tree);
  const body = element({ ...tree.root, tag: 'div' }, assets, false, tree);
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<svg xmlns="${SVG}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    (tree.name ? `<title>${text(tree.name)}</title>` : '') +
    `<style>${cdata(`${RESET}\n${css}`)}</style>` +
    `<foreignObject x="0" y="0" width="${width}" height="${height}">${body}</foreignObject>` +
    '</svg>\n'
  );
}
