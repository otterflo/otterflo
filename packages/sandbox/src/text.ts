// Text that leaves a sandbox for the run's events: approval cards, step titles and summaries,
// error messages. Postgres refuses U+0000 in text and jsonb, and a lone UTF-16 surrogate (half
// an emoji, as `"…".slice()` can leave) in jsonb, so every cut here is on a character boundary.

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

/** The last `max` characters at most, never starting in the middle of one. */
export function tailText(value: string, max: number): string {
  if (max <= 0) return '';
  const tail = value.length > max * 2 ? value.slice(value.length - max * 2) : value;
  const clean = safeText(tail);
  if (clean.length <= max) return clean;
  const characters = Array.from(clean);
  return characters.length <= max ? clean : characters.slice(characters.length - max).join('');
}

/** The longest start of `value` that is at most `maxBytes` of UTF-8, cut between characters. */
export function clipBytes(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value) <= maxBytes) return value;
  let bytes = 0;
  let out = '';
  for (const character of value) {
    bytes += Buffer.byteLength(character);
    if (bytes > maxBytes) break;
    out += character;
  }
  return out;
}
