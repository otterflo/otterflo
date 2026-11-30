// Text that Postgres stores: `text` and `jsonb` refuse U+0000, and `jsonb` refuses a lone UTF-16
// surrogate (half an emoji, as `"…".slice()` can leave). One such string in a run event used to
// stop event storage for every run, so everything an agent, a person or a sandbox wrote goes
// through here before it is stored. Framework-free.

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
  const clean = safeText(value);
  const characters = Array.from(clean);
  if (characters.length <= max) return clean;
  if (max <= 0) return '';
  return `${characters.slice(0, max - 1).join('')}…`;
}

/** Every string in a JSON-like value (keys included) made safe, for a `jsonb` column. */
export function safeJson<T>(value: T): T {
  if (typeof value === 'string') return safeText(value) as T;
  if (Array.isArray(value)) return value.map((item) => safeJson(item)) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [safeText(key), safeJson(item)])) as T;
  }
  return value;
}
