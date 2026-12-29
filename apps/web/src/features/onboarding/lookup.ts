/**
 * Rules and words for the lookup that reads a company's website: when it starts, what it looks at now,
 * and where it found something.
 */
import type { CompanyDraft } from "./draft";
import { websiteDomain } from "./email";
import { forAnotherSite } from "./findings";
import type { CheckId, Finding, FindingSource, Lookup } from "./types";

/** A website somebody asked for, or the domain of their own address, with which the page began by itself. */
export interface AskedWebsite {
  website: string;
  byThem: boolean;
}

/**
 * Whether the page still begins by itself, with the domain of the person's own address: they have
 * said nothing about a website yet. A try that couldn't start leaves that domain in the field, so a
 * reload begins again. A personal address (no `ownDomain`) says nothing about a company.
 */
export function beginsByItself({ website, blank, mine }: Pick<CompanyDraft, "website" | "blank" | "mine">, ownDomain: string | null): boolean {
  return ownDomain !== null && !blank && !mine && (website === null || website === ownDomain);
}

/** What changes once a website is being read: `before` is the draft it was asked with, `last` the one by now. */
export function readingStarted(before: CompanyDraft, last: CompanyDraft, { website, byThem }: AskedWebsite, lookupId: string, found: readonly Finding[]): Partial<CompanyDraft> {
  // What somebody typed in the field meanwhile stays there.
  const newer = last.website !== null && websiteDomain(last.website) !== website;
  const next = { lookupId, website: newer ? last.website : null };
  if (!byThem || (last.blank && !before.blank)) return next;
  // What was typed by hand stays, and the website fills in the rest.
  const mine = last.mine || (last.blank && Object.keys(last.own.edits).length > 0);
  return { ...next, blank: false, mine, ...(mine ? null : { found: forAnotherSite(last.found, found) }) };
}

/** The same when its reading couldn't start: the address stays in the field, to try again. Whoever asked for it can fill in the rest at once. */
export function readingMissed(last: CompanyDraft, { website, byThem }: AskedWebsite): Partial<CompanyDraft> {
  return { website: last.website ?? (last.blank ? null : website), ...(byThem ? { blank: true } : null) };
}

/**
 * Whether Continue first reads the website in the field: what stands under it is still the last one's.
 * What somebody filled in by hand doesn't wait for an address that can't be read right now.
 */
export function readsFirst({ unread, missed, byHand }: { unread: boolean; missed: boolean; byHand: boolean }): boolean {
  return unread && !(missed && byHand);
}

/** What is wrong with the website's field. Nothing is, once they have no website and it is empty: also when the page's own try fails only then. */
export function fieldIssue(issue: string | null, { blank, website }: Pick<CompanyDraft, "blank" | "website">): string | null {
  return blank && website === null ? null : issue;
}

const READING: Record<CheckId, string> = {
  homepage: "Reading the homepage",
  name: "Looking for the name",
  logo: "Looking for the logo",
  colors: "Looking for the colors",
  businessType: "Seeing what kind of company it is",
  description: "Looking for what it does",
  tools: "Seeing which tools it uses",
  enrichment: "Looking up its size and place",
};

/** The check being read now: the first one still pending, while the lookup runs. */
export function runningCheck(lookup: Pick<Lookup, "checks" | "status"> | null): CheckId | null {
  if (!lookup || lookup.status !== "running") return null;
  return lookup.checks.find((check) => check.status === "pending")?.id ?? null;
}

/** One line while the website is read, after the checks as they really go. */
export function readingLine(lookup: Pick<Lookup, "checks" | "status"> | null): string {
  const check = runningCheck(lookup);
  return check ? READING[check] : lookup && lookup.checks.length ? "Almost done" : READING.homepage;
}

/** A page as people write it: `https://www.acme.example/about/` → `acme.example/about`. */
export function pageName(url: string): string {
  try {
    const { hostname, pathname } = new URL(url);
    return `${hostname.replace(/^www\./, "")}${pathname.replace(/\/$/, "")}`;
  } catch {
    return url;
  }
}

/** Where something was found, for the tooltip on it. Null for what the person typed. */
export function sourceLine(source: FindingSource | null): string | null {
  if (!source) return null;
  if (source.kind === "enrichment") return "From a company directory";
  if (source.kind === "logo") return "From the logo";
  return source.url ? `From ${pageName(source.url)}` : "From the web address";
}
