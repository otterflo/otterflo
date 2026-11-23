// Text the worker writes to a run's events. The API stores events in Postgres, which refuses
// U+0000 in text and jsonb, and a lone UTF-16 surrogate (half an emoji, as `"…".slice()` can
// leave) in jsonb. One such event used to stop event storage for every run, so every string
// an event carries goes through here. The API keeps its own copy (common/lib/safe-text.ts).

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

/** Every string in a JSON-like value (keys included) made safe, for an event's data. */
export function safeJson<T>(value: T): T {
  if (typeof value === 'string') return safeText(value) as T;
  if (Array.isArray(value)) return value.map((item) => safeJson(item)) as T;
  const prototype = value && typeof value === 'object' ? Object.getPrototypeOf(value) : undefined;
  if (prototype === Object.prototype || prototype === null) {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [safeText(key), safeJson(item)])) as T;
  }
  return value;
}
