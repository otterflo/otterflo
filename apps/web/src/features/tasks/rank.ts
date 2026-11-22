/*
 * Ranks order tasks within a board column (contracts/tasks-api.md, "Defaults and ordering").
 * They are fractional index strings in the format of the `fractional-indexing` package: base 62,
 * an integer part then a fraction ("a0", "a0V", "a1"). This is that package's algorithm, the
 * same one the API checks ranks with (apps/api/src/tasks/lib/rank.ts), kept here so the web app
 * needs no new dependency. Ranks compare by plain character codes.
 */

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ZERO = DIGITS[0]!;
const SMALLEST_INTEGER = `A${ZERO.repeat(26)}`;

/** A rank that is not in the fractional index format, or no rank fits. */
export class RankError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RankError";
  }
}

/** Orders ranks by character codes, as the API does (`COLLATE "C"`), with missing ranks last. */
export function compareRanks(a: string | null | undefined, b: string | null | undefined): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return a < b ? -1 : 1;
}

/** Length of the integer part that starts with `head`: "a" is 2 ("a0"), "b" is 3, "Z" is 2, "Y" is 3. */
function integerLength(head: string): number {
  if (head >= "a" && head <= "z") return head.charCodeAt(0) - "a".charCodeAt(0) + 2;
  if (head >= "A" && head <= "Z") return "Z".charCodeAt(0) - head.charCodeAt(0) + 2;
  throw new RankError(`A rank can't start with "${head}".`);
}

function integerPart(key: string): string {
  const length = integerLength(key[0] ?? "");
  if (length > key.length) throw new RankError(`"${key}" is not a valid rank.`);
  return key.slice(0, length);
}

function check(key: string): void {
  if (!key || key === SMALLEST_INTEGER) throw new RankError(`"${key}" is not a valid rank.`);
  for (const char of key) {
    if (!DIGITS.includes(char)) throw new RankError(`"${key}" is not a valid rank.`);
  }
  const fraction = key.slice(integerPart(key).length);
  if (fraction.endsWith(ZERO)) throw new RankError(`"${key}" is not a valid rank.`);
}

/** Whether `key` is a valid rank. */
export function isRank(key: unknown): key is string {
  if (typeof key !== "string" || key.length > 64) return false;
  try {
    check(key);
    return true;
  } catch {
    return false;
  }
}

/** A fraction between `a` and `b` (digits after the integer part). `b` null means no upper bound. */
function midpoint(a: string, b: string | null): string {
  if (b !== null && a >= b) throw new RankError(`${a} is not before ${b}.`);
  if (b) {
    // Skip the common prefix, reading a missing digit of `a` as zero.
    let n = 0;
    while ((a[n] ?? ZERO) === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const digitA = a ? DIGITS.indexOf(a[0]!) : 0;
  const digitB = b !== null ? DIGITS.indexOf(b[0]!) : DIGITS.length;
  if (digitB - digitA > 1) return DIGITS[Math.round(0.5 * (digitA + digitB))]!;
  // The first digits are next to each other.
  if (b && b.length > 1) return b.slice(0, 1);
  return DIGITS[digitA]! + midpoint(a.slice(1), null);
}

function incrementInteger(x: string): string | null {
  const [head, ...digits] = x.split("") as [string, ...string[]];
  let carry = true;
  for (let i = digits.length - 1; carry && i >= 0; i--) {
    const d = DIGITS.indexOf(digits[i]!) + 1;
    if (d === DIGITS.length) {
      digits[i] = ZERO;
    } else {
      digits[i] = DIGITS[d]!;
      carry = false;
    }
  }
  if (!carry) return head + digits.join("");
  if (head === "Z") return `a${ZERO}`;
  if (head === "z") return null;
  const next = String.fromCharCode(head.charCodeAt(0) + 1);
  if (next > "a") digits.push(ZERO);
  else digits.pop();
  return next + digits.join("");
}

function decrementInteger(x: string): string | null {
  const [head, ...digits] = x.split("") as [string, ...string[]];
  const last = DIGITS[DIGITS.length - 1]!;
  let borrow = true;
  for (let i = digits.length - 1; borrow && i >= 0; i--) {
    const d = DIGITS.indexOf(digits[i]!) - 1;
    if (d === -1) {
      digits[i] = last;
    } else {
      digits[i] = DIGITS[d]!;
      borrow = false;
    }
  }
  if (!borrow) return head + digits.join("");
  if (head === "a") return `Z${last}`;
  if (head === "A") return null;
  const previous = String.fromCharCode(head.charCodeAt(0) - 1);
  if (previous < "Z") digits.push(last);
  else digits.pop();
  return previous + digits.join("");
}

/**
 * A rank that sorts after `a` and before `b`. Null means "no neighbour on that side", so
 * `rankBetween(null, null)` is the first rank ("a0") and `rankBetween(last, null)` goes after `last`.
 */
export function rankBetween(a: string | null, b: string | null): string {
  if (a !== null) check(a);
  if (b !== null) check(b);
  if (a !== null && b !== null && a >= b) throw new RankError(`${a} is not before ${b}.`);
  if (a === null) {
    if (b === null) return `a${ZERO}`;
    const ib = integerPart(b);
    const fb = b.slice(ib.length);
    if (ib === SMALLEST_INTEGER) return ib + midpoint("", fb);
    if (ib < b) return ib;
    const decremented = decrementInteger(ib);
    if (decremented === null) throw new RankError("No rank fits before that one.");
    return decremented;
  }
  if (b === null) {
    const ia = integerPart(a);
    const incremented = incrementInteger(ia);
    return incremented === null ? ia + midpoint(a.slice(ia.length), null) : incremented;
  }
  const ia = integerPart(a);
  const fa = a.slice(ia.length);
  const ib = integerPart(b);
  const fb = b.slice(ib.length);
  if (ia === ib) return ia + midpoint(fa, fb);
  const incremented = incrementInteger(ia);
  if (incremented === null) throw new RankError("No rank fits after that one.");
  if (incremented < b) return incremented;
  return ia + midpoint(fa, null);
}
