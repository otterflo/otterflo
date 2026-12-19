/*
 * How the Lookups pages write prices, money and counts (contracts/lookups.md, "format.ts").
 * Prices come in micro-dollars (1 cent = 10,000), money in cents to 4 decimals.
 */
import { formatCents } from "@/features/spend/money";
import type { Answerer, LookupCategory, LookupPrice, LookupUnit } from "./types";

const MICROS_PER_CENT = 10_000;

/**
 * A price of one unit: under 1¢ at most two significant digits ("0.1¢", "0.012¢"), under a dollar
 * in cents ("2¢", "1.5¢"), else dollars ("$1.20").
 */
export function centsLabel(micros: number): string {
  const cents = Math.max(0, micros) / MICROS_PER_CENT;
  if (cents === 0) return "0¢";
  if (cents < 1) return `${trimZeros(cents.toPrecision(2))}¢`;
  if (cents < 100) return `${trimZeros(cents.toFixed(1))}¢`;
  return formatCents(cents);
}

function trimZeros(text: string): string {
  // toPrecision can answer in exponent form for tiny values; Number() brings it back to decimals.
  const plain = /e/i.test(text) ? String(Number(text)) : text;
  return plain.includes(".") ? plain.replace(/0+$/, "").replace(/\.$/, "") : plain;
}

/** What one unit is, after a price that isn't per call: "per 10", "per page", "per match". */
export function unitLabel(unit: LookupUnit, per?: number): string {
  if (unit === "results") return `per ${per && per > 1 ? per : 1}`;
  if (unit === "page") return "per page";
  if (unit === "match") return "per match";
  return "per call";
}

/**
 * P10's Per call column: "0.2¢", "from 0.1¢" when the price depends on the input, and the unit
 * when it isn't a call ("2¢ per 10"). The column's header already says "per call".
 */
export function priceLabel(price: LookupPrice | null): string {
  if (!price) return "—";
  const ranged = price.fromMicros < price.micros || (price.variants?.length ?? 0) > 0;
  const amount = centsLabel(ranged ? Math.min(price.fromMicros, ...(price.variants ?? []).map((variant) => variant.fromMicros)) : price.micros);
  const unit = price.unit === "call" ? "" : ` ${unitLabel(price.unit, price.per)}`;
  return `${ranged ? "from " : ""}${amount}${unit}`;
}

/** Money as the account pages write it: "$7.31", "$0.04". */
export function moneyLabel(cents: number): string {
  return formatCents(cents);
}

/** A cap: "$50", "$12.50". */
export function capLabel(cents: number): string {
  return formatCents(cents, { whole: true });
}

const COUNT = new Intl.NumberFormat("en-US");

export function countLabel(count: number): string {
  return COUNT.format(count);
}

/** "1 lookup", "3,461 lookups". */
export function lookupsCount(count: number): string {
  return `${countLabel(count)} ${count === 1 ? "lookup" : "lookups"}`;
}

/** P9's card line: "10 lookups · from 0.1¢". */
export function categoryLine(category: Pick<LookupCategory, "lookups" | "fromMicros">): string {
  return category.fromMicros === null ? lookupsCount(category.lookups) : `${lookupsCount(category.lookups)} · from ${centsLabel(category.fromMicros)}`;
}

/** "9 of 10 on". */
export function onLine(on: number, of: number): string {
  return `${countLabel(on)} of ${countLabel(of)} on`;
}

/** The first word of a name: "Alex Morgan" → "Alex". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

const SHORT_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** "Off · by Alex, Dec 10", or "Off" when the API doesn't say who. */
export function offLine(category: Pick<LookupCategory, "offBy" | "offAt">): string {
  const by = category.offBy ? `by ${firstName(category.offBy.name)}` : null;
  const at = category.offAt ? SHORT_DATE.format(new Date(category.offAt)) : null;
  if (by && at) return `Off · ${by}, ${at}`;
  if (by) return `Off · ${by}`;
  if (at) return `Off · ${at}`;
  return "Off";
}

/** P10's team folder row: "18 · $0.07". */
export function usageLine(calls: number, cents: number): string {
  return `${countLabel(calls)} · ${moneyLabel(cents)}`;
}

/**
 * P11's line under an answerer, whose own name is the line above it: "HubSpot · shared account,
 * added by Dana".
 */
export function answererLine(answerer: Pick<Answerer, "providerName" | "owner" | "createdBy">): string {
  const whose = answerer.owner.kind === "workspace" ? "shared account" : `${firstName(answerer.owner.name)}'s account`;
  return answerer.createdBy ? `${answerer.providerName} · ${whose}, added by ${firstName(answerer.createdBy.name)}` : `${answerer.providerName} · ${whose}`;
}

/** An answering account by its own name, its handle second: "Acme HubSpot · acme.example". */
export function answererName(answerer: Pick<Answerer, "name" | "handle">): string {
  return answerer.handle && answerer.handle.toLowerCase() !== answerer.name.toLowerCase() ? `${answerer.name} · ${answerer.handle}` : answerer.name;
}
