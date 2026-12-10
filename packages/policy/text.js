// Text that Postgres stores: `text` and `jsonb` refuse U+0000, and `jsonb` refuses a lone UTF-16
// surrogate (half an emoji, as `"…".slice()` can leave). One such string in a run event used to
// stop event storage for every run, so what agents, people and sandboxes write goes through here
// before it is stored. Rust strings can't hold a lone surrogate (a decoder has made it U+FFFD
// before any rule sees it), so crates/otterflo-policy only drops NUL (src/text.rs). Here too a
// lone surrogate is judged by the units next to it as given, before NUL goes, so a NUL between
// the halves of an emoji never joins them.

const NUL = /\u0000/g;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const UNSAFE = /[\u0000\uD800-\uDFFF]/;

/** The same text with each lone surrogate replaced by U+FFFD, and without NUL. */
export function safeText(value) {
  return value.replace(LONE_SURROGATE, '�').replace(NUL, '');
}

/**
 * `[text, cut]`: `value` made safe (`safeText`) and cut to at most `max` characters, never through
 * one, with "…" as the last character when something was cut. Characters are code points, so an
 * emoji counts once. Only as much of a long text is read as the characters kept take.
 */
export function clipped(value, max) {
  if (value.length <= max && !UNSAFE.test(value)) return [value, false];
  if (max <= 0) return ['', safeText(value).length > 0];
  let out = '';
  let count = 0;
  // `out`'s length once it held max - 1 characters: where a cut goes.
  let beforeLast = 0;
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i);
    if (unit === 0) continue;
    let character;
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        character = value.slice(i, i + 2);
        i++;
      } else {
        character = '�';
      }
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      // A pair's second half is taken with its first: this one stands alone.
      character = '�';
    } else {
      character = value[i];
    }
    if (count === max) return [`${out.slice(0, beforeLast)}…`, true];
    if (count === max - 1) beforeLast = out.length;
    out += character;
    count++;
  }
  return [out, false];
}

/** At most `max` characters of `value`, made safe, with "…" as the last character when something was cut. */
export function clipText(value, max) {
  return clipped(value, max)[0];
}

/** Maps UTF-16 units so that comparing them orders strings by code point, as Rust orders `str`. */
const inCodePointOrder = (unit) => (unit >= 0xd800 ? (unit >= 0xe000 ? unit - 0x800 : unit + 0x2000) : unit);

/** Negative, zero or positive as `a` comes before, with or after `b` in code point order. */
export function compareCodePoints(a, b) {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x !== y) return inCodePointOrder(x) - inCodePointOrder(y);
  }
  return a.length - b.length;
}
