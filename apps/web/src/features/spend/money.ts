/*
 * Money as the spend screens write it (contracts/spend.md): the API sends US cents, kept to
 * hundredths of a cent. "$3,409.40", "$5", "$0.40".
 */

const WITH_CENTS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const WHOLE = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 });

/**
 * Cents as dollars. `whole`: whole dollars without cents when the amount has none ("$5,000",
 * "$600"), and with them when it has ("$12.50"): limits and caps read that way.
 */
export function formatCents(cents: number, options: { whole?: boolean } = {}): string {
  const value = Number.isFinite(cents) ? cents : 0;
  // Rounded to whole cents first, so 0.999 shows as "$0.01" and never as "-$0.00".
  const rounded = Math.round(value) / 100;
  const amount = Object.is(rounded, -0) ? 0 : rounded;
  if (options.whole && Number.isInteger(amount)) return WHOLE.format(amount);
  return WITH_CENTS.format(amount);
}

/** Dollars typed in a field ("12.5", "$1,200") as whole cents, or null when it isn't an amount. */
export function parseDollars(text: string): number | null {
  const cleaned = text.trim().replace(/^\$/, "").replace(/,/g, "").trim();
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const cents = Math.round(Number(cleaned) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** A month as the API names it (`2026-11`) in a sentence: "November", or "November 2026" with `year`. */
export function monthLabel(month: string, options: { year?: boolean } = {}): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return date.toLocaleString("en-US", { month: "long", ...(options.year ? { year: "numeric" } : {}), timeZone: "UTC" });
}

/** The first day of the next month, when a monthly budget resets: "Dec 1". */
export function resetsOn(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return "";
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]), 1));
  return date.toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** This month in UTC, as the API names months: `2026-11`. */
export function currentMonth(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}
