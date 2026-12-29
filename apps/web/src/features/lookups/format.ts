/*
 * How the Lookups pages write prices, money and counts (contracts/lookups.md, "format.ts").
 * Prices come in micro-dollars (1 cent = 10,000), money in cents to 4 decimals.
 */
import { formatCents } from "@/features/spend/money";
import { firstName } from "@/lib/storage/authors";
import type { Answerer, LookupCategory, LookupPrice, LookupUnit, TeamLookupRow } from "./types";

const MICROS_PER_CENT = 10_000;

/**
 * A price of one unit: under 1¢ at most two significant digits ("0.1¢", "0.012¢"), under a dollar
 * in cents ("2¢", "1.5¢"), else dollars ("$1.20"). `most`: rounded up, for "up to 1.4¢".
 */
export function centsLabel(micros: number, most = false): string {
  const exact = Math.max(0, micros) / MICROS_PER_CENT;
  if (exact === 0) return "0¢";
  const cents = most ? roundedUp(exact) : exact;
  if (cents < 1) return `${trimZeros(cents.toPrecision(2))}¢`;
  if (cents < 100) return `${trimZeros(cents.toFixed(1))}¢`;
  return formatCents(cents);
}

/** Up to the last digit a label shows: two significant under a cent, tenths above. */
function roundedUp(cents: number): number {
  const scale = cents < 1 ? 10 ** (1 - Math.floor(Math.log10(cents))) : 10;
  return Math.ceil(Number((cents * scale).toPrecision(12))) / scale;
}

function trimZeros(text: string): string {
  // toPrecision can answer in exponent form for tiny values; Number() brings it back to decimals.
  const plain = /e/i.test(text) ? String(Number(text)) : text;
  return plain.includes(".") ? plain.replace(/0+$/, "").replace(/\.$/, "") : plain;
}

/** What one unit is, after a price that isn't per call: "per 10", "per result", "per page", "per match", "per keyword". */
export function unitLabel(unit: LookupUnit, per?: number): string {
  if (unit === "results") return per && per > 1 ? `per ${per}` : "per result";
  if (unit === "page") return "per page";
  if (unit === "match") return "per match";
  if (unit === "keyword") return "per keyword";
  return "per call";
}

/**
 * One price: "0.2¢", with its unit when it isn't a call ("2¢ per 10"). A range comes in two parts:
 * what most calls cost ("usually 0.085¢", said only when the service says so) or the least one can
 * ("from 0.1¢"), and the most ("up to 2.5¢"), which is what a call holds.
 */
export function priceLines(price: LookupPrice | null): { price: string; most: string | null } {
  if (!price) return { price: "—", most: null };
  // Free ones (reading an audit already paid for) say nothing about what a call costs.
  const variants = (price.variants ?? []).filter((variant) => variant.micros > 0);
  const unit = price.unit === "call" ? "" : ` ${unitLabel(price.unit, price.per)}`;
  const least = Math.min(price.fromMicros, ...variants.map((variant) => variant.fromMicros));
  const most = Math.max(price.micros, ...variants.map((variant) => variant.micros));
  // A variant priced by another unit (a page, not a call) has no "up to" of this one's.
  const mixed = variants.some((variant) => variant.unit !== price.unit || variant.per !== price.per);
  if (mixed) return { price: `from ${centsLabel(least)}${unit}`, most: null };
  if (least >= most) return { price: `${centsLabel(price.micros)}${unit}`, most: null };
  const low = price.usualMicros === undefined ? `from ${centsLabel(least)}` : `usually ${centsLabel(price.usualMicros)}`;
  return { price: low, most: `up to ${centsLabel(most, true)}${unit}` };
}

/** A price as a row writes it: "0.1¢ a call", "usually 0.085¢, up to 2.5¢ a call", "0.2¢ per 10". */
export function priceWords(price: LookupPrice | null): string | null {
  if (!price) return null;
  const { price: low, most } = priceLines(price);
  // "from" without a most is priced by the call in one way and by the page in another.
  const each = price.unit === "call" && (most || !low.startsWith("from")) ? " a call" : "";
  return `${most ? `${low}, ${most}` : low}${each}`;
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

/** How many there are: "1 lookup", "58 lookups". */
export function lookupsCount(count: number): string {
  return `${countLabel(count)} ${count === 1 ? "lookup" : "lookups"}`;
}

/** How often agents used them: "1 call", "3,461 calls". */
export function callsCount(count: number): string {
  return `${countLabel(count)} ${count === 1 ? "call" : "calls"}`;
}

/** How many of a category's lookups agents can use: "17 lookups", or "16 of 17 on" when some are off. */
export function usableLine({ lookupsOn, available }: Pick<LookupCategory, "lookupsOn" | "available">): string {
  return lookupsOn === available ? lookupsCount(available) : `${countLabel(lookupsOn)} of ${countLabel(available)} on`;
}

/** The reader's own day. */
const SHORT_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
/** The server's month starts at midnight UTC. */
const LONG_DATE = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

/** "Off · by Alex, Dec 10", or "Off" when the API doesn't say who. */
export function offLine(category: Pick<LookupCategory, "offBy" | "offAt">): string {
  const by = category.offBy ? `by ${firstName(category.offBy.name)}` : null;
  const at = category.offAt ? SHORT_DATE.format(new Date(category.offAt)) : null;
  if (by && at) return `Off · ${by}, ${at}`;
  if (by) return `Off · ${by}`;
  if (at) return `Off · ${at}`;
  return "Off";
}

/** What a team folder used of a category this month: "18 calls · $0.07". Null where it used none. */
export function usageLine(calls: number, cents: number): string | null {
  return calls === 0 ? null : `${callsCount(calls)} · ${moneyLabel(cents)}`;
}

/** Which team folders use a category: "Used by everyone", "Used by 3 of 4 folders", "Used by Marketing". */
export function foldersLine(teams: ReadonlyArray<Pick<TeamLookupRow, "name" | "on">>): string {
  const on = teams.filter((team) => team.on);
  if (on.length === teams.length) return "Used by everyone";
  if (on.length === 0) return "Used by nobody";
  return on.length === 1 ? `Used by ${on[0]!.name}` : `Used by ${countLabel(on.length)} of ${countLabel(teams.length)} folders`;
}

/** When the month's cap starts over: "January 1". */
export function resetDay(resetsAt: string): string {
  const day = new Date(resetsAt);
  return Number.isNaN(day.getTime()) ? "the 1st" : LONG_DATE.format(day);
}

/** The line under an account, whose own name is the line above it: "HubSpot · shared account, added by Dana". */
export function answererLine(answerer: Pick<Answerer, "providerName" | "owner" | "createdBy">): string {
  const whose = answerer.owner.kind === "workspace" ? "shared account" : `${firstName(answerer.owner.name)}'s account`;
  return answerer.createdBy ? `${answerer.providerName} · ${whose}, added by ${firstName(answerer.createdBy.name)}` : `${answerer.providerName} · ${whose}`;
}

/** An answering account by its own name, its handle second: "Acme HubSpot · acme.example". */
export function answererName(answerer: Pick<Answerer, "name" | "handle">): string {
  return answerer.handle && answerer.handle.toLowerCase() !== answerer.name.toLowerCase() ? `${answerer.name} · ${answerer.handle}` : answerer.name;
}
