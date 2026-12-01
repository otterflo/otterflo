// Text the agent sends the runner, which puts it in the run's events. The API stores events in
// Postgres, which refuses U+0000 and lone UTF-16 surrogates (half an emoji, as `"…".slice()` can
// leave). The API keeps its own copy (apps/api/src/common/lib/safe-text.ts).

const NUL = /\u0000/g;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** The same text without NUL, with each lone surrogate replaced by U+FFFD. */
export function safeText(value: string): string {
  return value.replace(NUL, '').replace(LONE_SURROGATE, '�');
}

/**
 * At most `max` characters, never cutting one in half, with "…" as the last character when
 * something was cut. Characters are code points, so an emoji counts once.
 */
export function clipText(value: string, max: number): string {
  if (max <= 0) return '';
  // A character is at most two UTF-16 units, so nothing past 2 × max can be kept: the rest of a
  // long text is never cleaned or split into characters.
  const head = value.length > max * 2 ? value.slice(0, max * 2) : value;
  const clean = safeText(head);
  const cut = head.length < value.length;
  if (!cut && clean.length <= max) return clean;
  const characters = Array.from(clean);
  if (!cut && characters.length <= max) return clean;
  return `${characters.slice(0, max - 1).join('')}…`;
}
