// A small HTML scanner for the onboarding lookup: the tags and text a company's homepage and About
// page give (titles, meta tags, links, scripts, images, JSON-LD). Not a full parser: it finds tags
// by scanning forward and never runs or renders anything. Every scan is linear in the page's
// length, so a hostile page (thousands of unclosed tags) can't stall the API. Framework-free.

export interface LinkTag {
  rel: string[];
  href: string;
  sizes: string | null;
  type: string | null;
}

export interface ScriptTag {
  src: string | null;
  type: string | null;
  /** Inline code, at most 20,000 characters. */
  inline: string;
}

export interface AnchorTag {
  href: string;
  text: string;
}

export interface ImageTag {
  src: string;
  alt: string;
  className: string;
  id: string;
  /** Inside <header> or <nav>, or one of the first three images of a page without either. */
  inHeader: boolean;
}

export interface PageScan {
  /** The page's own URL, after redirects: relative links resolve against it (or <base>). */
  url: string;
  title: string | null;
  /** `name`, `property` and `itemprop` meta tags by lower-cased key: `description`, `og:site_name`, `theme-color`. */
  meta: Map<string, string>;
  links: LinkTag[];
  scripts: ScriptTag[];
  anchors: AnchorTag[];
  images: ImageTag[];
  /** Parsed `application/ld+json` blocks, flattened (`@graph` included). */
  jsonLd: Array<Record<string, unknown>>;
  h1: string | null;
  /** The first paragraph of at least 40 characters. */
  firstParagraph: string | null;
  /** The page's visible text, whitespace collapsed, at most 8,000 characters. */
  text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', middot: '·', rsquo: '’', lsquo: '‘', hellip: '…' };

/** Decodes the common HTML entities and numeric references. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, name: string) => {
    const lower = name.toLowerCase();
    if (lower.startsWith('#x')) return safeCodePoint(parseInt(lower.slice(2), 16)) ?? whole;
    if (lower.startsWith('#')) return safeCodePoint(parseInt(lower.slice(1), 10)) ?? whole;
    return ENTITIES[lower] ?? whole;
  });
}

function safeCodePoint(code: number): string | null {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return null;
  return String.fromCodePoint(code);
}

/** Text without tags, entities decoded, whitespace collapsed. */
const clean = (text: string) => decodeEntities(text.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Attributes of a tag's inside (`name="value"`, `name='value'`, `name=value`, `name`), lower-cased names. */
export function parseAttributes(inside: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const pattern = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of inside.slice(0, 4_000).matchAll(pattern)) {
    const name = match[1]!.toLowerCase();
    if (attributes.has(name)) continue;
    attributes.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ''));
  }
  return attributes;
}

/** A URL resolved against the page, http(s) only; null for anything else. */
export function resolveUrl(href: string, base: string): string | null {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#') || /^(javascript|data|mailto|tel|blob|vbscript):/i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed, base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

interface Element {
  start: number;
  /** The tag's attributes, as written. */
  attributes: string;
  inner: string;
  end: number;
}

/** Elements `<tag …>…</tag>`, in order, not nested in each other. Stops at the first one never closed. */
function* elements(source: string, lower: string, tag: string): Generator<Element> {
  const open = `<${tag}`;
  const close = `</${tag}`;
  let from = 0;
  for (;;) {
    const start = lower.indexOf(open, from);
    if (start < 0) return;
    const after = lower[start + open.length];
    if (after !== undefined && !/[\s>\/]/.test(after)) {
      from = start + open.length;
      continue;
    }
    const openEnd = source.indexOf('>', start);
    if (openEnd < 0) return;
    // `</a` must not be `</article>`.
    let closeAt = lower.indexOf(close, openEnd + 1);
    while (closeAt >= 0 && /[^\s>]/.test(lower[closeAt + close.length] ?? '>')) closeAt = lower.indexOf(close, closeAt + close.length);
    if (closeAt < 0) return;
    const closeEnd = source.indexOf('>', closeAt);
    const end = closeEnd < 0 ? source.length : closeEnd + 1;
    yield { start, attributes: source.slice(start + open.length, openEnd), inner: source.slice(openEnd + 1, closeAt), end };
    from = end;
  }
}

/** Opening tags `<tag …>` (void elements: meta, link, img, base), with where each starts. */
function* openTags(source: string, lower: string, tag: string): Generator<{ start: number; attributes: string }> {
  const open = `<${tag}`;
  let from = 0;
  for (;;) {
    const start = lower.indexOf(open, from);
    if (start < 0) return;
    const after = lower[start + open.length];
    from = start + open.length;
    if (after !== undefined && !/[\s>\/]/.test(after)) continue;
    const end = source.indexOf('>', start);
    if (end < 0) return;
    yield { start, attributes: source.slice(start + open.length, end) };
    from = end + 1;
  }
}

/** `source` without the spans `[start, end)` given, each replaced by a space. */
function without(source: string, spans: Array<[number, number]>): string {
  if (!spans.length) return source;
  spans.sort((a, b) => a[0] - b[0]);
  const parts: string[] = [];
  let at = 0;
  for (const [start, end] of spans) {
    if (start < at) continue;
    parts.push(source.slice(at, start), ' ');
    at = end;
  }
  parts.push(source.slice(at));
  return parts.join('');
}

/** `source` without comments. An unclosed comment hides the rest, as browsers do. */
function withoutComments(source: string): string {
  const parts: string[] = [];
  let at = 0;
  for (;;) {
    const start = source.indexOf('<!--', at);
    if (start < 0) break;
    parts.push(source.slice(at, start), ' ');
    const end = source.indexOf('-->', start + 4);
    if (end < 0) return parts.join('');
    at = end + 3;
  }
  parts.push(source.slice(at));
  return parts.join('');
}

function flattenJsonLd(value: unknown, into: Array<Record<string, unknown>>, depth = 0): void {
  if (depth > 4 || into.length > 50) return;
  if (Array.isArray(value)) {
    for (const item of value) flattenJsonLd(item, into, depth + 1);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  into.push(record);
  if (record['@graph']) flattenJsonLd(record['@graph'], into, depth + 1);
}

/** Scans a page's HTML. `url` is where it was fetched from. */
export function scanHtml(html: string, url: string): PageScan {
  const source = withoutComments(html);
  const lower = source.toLowerCase();

  let base = url;
  for (const tag of openTags(source, lower, 'base')) {
    const href = parseAttributes(tag.attributes).get('href');
    base = (href && resolveUrl(href, url)) || url;
    break;
  }

  const meta = new Map<string, string>();
  for (const tag of openTags(source, lower, 'meta')) {
    const attributes = parseAttributes(tag.attributes);
    const key = (attributes.get('property') ?? attributes.get('name') ?? attributes.get('itemprop') ?? '').toLowerCase().trim();
    const content = attributes.get('content');
    if (key && content !== undefined && !meta.has(key) && meta.size < 200) meta.set(key, content.trim().slice(0, 2_000));
  }

  const links: LinkTag[] = [];
  for (const tag of openTags(source, lower, 'link')) {
    if (links.length >= 200) break;
    const attributes = parseAttributes(tag.attributes);
    const href = attributes.get('href');
    const resolved = href ? resolveUrl(href, base) : null;
    if (!resolved) continue;
    links.push({
      rel: (attributes.get('rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean),
      href: resolved,
      sizes: attributes.get('sizes') ?? null,
      type: attributes.get('type') ?? null,
    });
  }

  const scripts: ScriptTag[] = [];
  const jsonLd: Array<Record<string, unknown>> = [];
  const hidden: Array<[number, number]> = [];
  for (const element of elements(source, lower, 'script')) {
    hidden.push([element.start, element.end]);
    if (scripts.length >= 200) continue;
    const attributes = parseAttributes(element.attributes);
    const src = attributes.get('src');
    const type = attributes.get('type')?.toLowerCase().trim() ?? null;
    scripts.push({ src: src ? resolveUrl(src, base) : null, type, inline: element.inner.slice(0, 20_000) });
    if (type === 'application/ld+json' && element.inner.length < 200_000) {
      try {
        flattenJsonLd(JSON.parse(element.inner.trim()), jsonLd);
      } catch {
        // Not JSON: skipped.
      }
    }
  }
  for (const tag of ['style', 'noscript', 'template', 'svg', 'head']) {
    for (const element of elements(source, lower, tag)) hidden.push([element.start, element.end]);
  }

  const anchors: AnchorTag[] = [];
  for (const element of elements(source, lower, 'a')) {
    if (anchors.length >= 500) break;
    const href = parseAttributes(element.attributes).get('href');
    const resolved = href ? resolveUrl(href, base) : null;
    if (resolved) anchors.push({ href: resolved, text: clean(element.inner.slice(0, 2_000)).slice(0, 200) });
  }

  // Images inside <header> or <nav> count as the header's; so do the first three of a page without either.
  const headerSpans: Array<[number, number]> = [];
  for (const tag of ['header', 'nav']) for (const element of elements(source, lower, tag)) headerSpans.push([element.start, element.end]);
  const images: ImageTag[] = [];
  let imageIndex = 0;
  for (const tag of openTags(source, lower, 'img')) {
    if (images.length >= 100) break;
    imageIndex += 1;
    const attributes = parseAttributes(tag.attributes);
    const src = attributes.get('src') ?? attributes.get('data-src');
    const resolved = src ? resolveUrl(src, base) : null;
    if (!resolved) continue;
    const inHeader = headerSpans.some(([start, end]) => tag.start >= start && tag.start < end) || (!headerSpans.length && imageIndex <= 3);
    images.push({ src: resolved, alt: attributes.get('alt') ?? '', className: attributes.get('class') ?? '', id: attributes.get('id') ?? '', inHeader });
  }

  let title: string | null = null;
  for (const element of elements(source, lower, 'title')) {
    title = clean(element.inner.slice(0, 2_000)).slice(0, 300) || null;
    break;
  }

  const body = without(source, hidden);
  const bodyLower = body.toLowerCase();
  let h1: string | null = null;
  for (const element of elements(body, bodyLower, 'h1')) {
    h1 = clean(element.inner.slice(0, 2_000)).slice(0, 300) || null;
    break;
  }
  let firstParagraph: string | null = null;
  let paragraphs = 0;
  for (const element of elements(body, bodyLower, 'p')) {
    if (++paragraphs > 200) break;
    const text = clean(element.inner.slice(0, 4_000));
    if (text.length >= 40) {
      firstParagraph = text.slice(0, 600);
      break;
    }
  }
  const text = clean(body.slice(0, 400_000).replace(/<(br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, '\n')).slice(0, 8_000);

  return { url, title, meta, links, scripts, anchors, images, jsonLd, h1, firstParagraph, text };
}

/** Decodes a page's bytes: the charset its meta tag names, else UTF-8. */
export function decodeHtml(body: Buffer): string {
  const head = body.subarray(0, 2048).toString('latin1');
  const charset = /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]{1,40})/i.exec(head)?.[1]?.toLowerCase();
  if (charset && charset !== 'utf-8' && charset !== 'utf8') {
    try {
      return new TextDecoder(charset).decode(body);
    } catch {
      // An unknown charset: read it as UTF-8.
    }
  }
  return new TextDecoder('utf-8').decode(body);
}
