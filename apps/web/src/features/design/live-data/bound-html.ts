/*
 * Reading and changing bound elements (`data-bind`, contracts/design.md "Live data") in an
 * artboard's sanitized HTML, as plain text: the transform runs on every render and the tests run
 * without a DOM. Sanitized HTML has no comments, scripts or styles, and text escapes `<`, so a
 * tag scanner that respects quoted attribute values is enough.
 */

/** A bound element: its `data-oid` (null when it has none yet) and its binding's id. */
export interface BoundElement {
  oid: string | null;
  bind: string;
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

// A start tag (with attributes, quoted values may hold `>`) or an end tag.
const TAG = /<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>/g;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function attributes(source: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const match of source.matchAll(ATTR)) {
    const name = match[1]!.toLowerCase();
    if (!result.has(name)) result.set(name, decode(match[2] ?? match[3] ?? match[4] ?? ""));
  }
  return result;
}

function decode(value: string): string {
  return value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

interface Span {
  oid: string | null;
  bind: string | null;
  /** Where the element's content starts: just after its start tag. */
  innerStart: number;
  /** Where its end tag starts; null for a void or self-closed element, or one never closed. */
  innerEnd: number | null;
}

/** Every element with its content's range, in document order. */
function scan(html: string): Span[] {
  const spans: Span[] = [];
  const open: { name: string; span: Span }[] = [];
  for (const match of html.matchAll(TAG)) {
    const index = match.index;
    if (match[4]) {
      const name = match[4].toLowerCase();
      // Close the nearest open element of that name, and anything left open inside it.
      for (let at = open.length - 1; at >= 0; at--) {
        if (open[at]!.name !== name) continue;
        open[at]!.span.innerEnd = index;
        open.length = at;
        break;
      }
      continue;
    }
    const name = match[1]!.toLowerCase();
    const attrs = attributes(match[2] ?? "");
    const span: Span = {
      oid: attrs.get("data-oid") ?? null,
      bind: attrs.get("data-bind") || null,
      innerStart: index + match[0].length,
      innerEnd: null,
    };
    spans.push(span);
    if (!VOID.has(name) && match[3] !== "/") open.push({ name, span });
  }
  return spans;
}

/** The bound elements of an artboard, in document order. */
export function boundElements(html: string): BoundElement[] {
  return scan(html)
    .filter((span) => span.bind)
    .map((span) => ({ oid: span.oid, bind: span.bind! }));
}

/** The binding an element shows, or null when it isn't bound (or isn't there). */
export function bindOf(html: string, oid: string): string | null {
  return scan(html).find((span) => span.oid === oid)?.bind ?? null;
}

/**
 * Swaps each bound element's content for what `content` draws for it, keeping the element and
 * its styles. `content` answers null to leave an element as it is (a binding the manifest
 * doesn't have). A bound element inside another bound element goes with its parent's content.
 */
export function replaceBoundContent(html: string, content: (bind: string, oid: string | null) => string | null): string {
  const swaps: { start: number; end: number; html: string }[] = [];
  let coveredUntil = -1;
  for (const span of scan(html)) {
    if (!span.bind || span.innerEnd === null) continue;
    if (span.innerStart < coveredUntil) continue;
    const next = content(span.bind, span.oid);
    if (next === null) continue;
    swaps.push({ start: span.innerStart, end: span.innerEnd, html: next });
    coveredUntil = span.innerEnd;
  }
  if (swaps.length === 0) return html;
  let result = "";
  let at = 0;
  for (const swap of swaps) {
    result += html.slice(at, swap.start) + swap.html;
    at = swap.end;
  }
  return result + html.slice(at);
}
