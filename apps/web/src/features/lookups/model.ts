/*
 * The Lookups pages' view logic, framework-free (contracts/lookups.md, P9 to P11): the Off tab,
 * search, the optimistic answers to a switch, and P11's menu.
 */
import type {
  Answerer,
  CategoryStatus,
  LookupCategory,
  LookupCategoryPage,
  LookupListItem,
  LookupRow,
  LookupsOverview,
  TeamLookupRow,
} from "./types";

/** Who changed something, for the optimistic "Off · by Alex, Dec 10". */
export interface Actor {
  userId: string;
  name: string;
}

export type LookupsTab = "all" | "off";

/** Whether a lookup is off where it matters: its own switch, or its category's. */
export function isOff(lookup: Pick<LookupListItem, "on" | "category">, categories: ReadonlyMap<string, Pick<LookupCategory, "on">>): boolean {
  return !lookup.on || categories.get(lookup.category)?.on === false;
}

function categoryMap(overview: Pick<LookupsOverview, "categories">): Map<string, LookupCategory> {
  return new Map(overview.categories.map((category) => [category.id, category]));
}

/** P9's Off tab: every lookup that is off, by its switch or its category's, in catalog order. */
export function offLookups(overview: Pick<LookupsOverview, "categories" | "lookups">): LookupListItem[] {
  const categories = categoryMap(overview);
  return overview.lookups.filter((lookup) => isOff(lookup, categories));
}

/** The tabs' counts: "All 50 / Off 6". */
export function tabCounts(overview: Pick<LookupsOverview, "categories" | "lookups">): { all: number; off: number } {
  return { all: overview.lookups.length, off: offLookups(overview).length };
}

function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Every word of the query appears somewhere in the haystack. */
function matchesAll(query: string, haystack: string[]): boolean {
  const words = normalize(query).split(" ").filter(Boolean);
  if (!words.length) return true;
  const text = normalize(haystack.join(" "));
  return words.every((word) => text.includes(word));
}

export interface LookupsSearch {
  categories: LookupCategory[];
  lookups: LookupListItem[];
}

/**
 * P9's search, by title, summary, category and platform names: the categories that match (their
 * own words, their platforms, or one of their lookups), and the lookups that match by their own
 * words or their category's title (the overview's list has no platforms per lookup).
 */
export function searchLookups(overview: Pick<LookupsOverview, "categories" | "lookups">, query: string): LookupsSearch {
  if (!query.trim()) return { categories: overview.categories, lookups: [] };
  const categories = categoryMap(overview);
  const lookups = overview.lookups.filter((lookup) => {
    const category = categories.get(lookup.category);
    return matchesAll(query, [lookup.title, lookup.summary ?? "", lookup.id.replace(/_/g, " "), category?.title ?? ""]);
  });
  const withLookups = new Set(lookups.map((lookup) => lookup.category));
  const matched = overview.categories.filter(
    (category) => withLookups.has(category.id) || matchesAll(query, [category.title, category.platformsNote, ...category.platforms.map((platform) => platform.name)]),
  );
  return { categories: matched, lookups };
}

/** A category's status after its switch moves, until the server answers. */
export function statusFor(on: boolean, category: Pick<LookupCategory, "available" | "lookupsOn">): CategoryStatus {
  if (!on) return "off";
  return category.available > 0 ? "active" : "coming_soon";
}

/** The overview after a category's switch, as the server will answer it. */
export function withCategoryOn(overview: LookupsOverview, categoryId: string, on: boolean, actor: Actor | null, now: Date = new Date()): LookupsOverview {
  return {
    ...overview,
    categories: overview.categories.map((category) =>
      category.id === categoryId
        ? {
            ...category,
            on,
            status: statusFor(on, category),
            offBy: on ? null : actor,
            offAt: on ? null : now.toISOString(),
          }
        : category,
    ),
  };
}

/** The category page after its switch. */
export function pageWithCategoryOn(page: LookupCategoryPage, on: boolean, actor: Actor | null, now: Date = new Date()): LookupCategoryPage {
  const available = page.lookups.filter((lookup) => lookup.available).length;
  return {
    ...page,
    category: {
      ...page.category,
      on,
      status: statusFor(on, { available, lookupsOn: page.category.lookupsOn }),
      offBy: on ? null : actor,
      offAt: on ? null : now.toISOString(),
    },
  };
}

/** "n of m on": lookups on and available, of all of them (an unavailable one is never in n). */
export function lookupsOn(rows: ReadonlyArray<Pick<LookupRow, "on" | "available">>): number {
  return rows.filter((row) => row.on && row.available).length;
}

/** The category page after a lookup's switch or its answerer changes. */
export function pageWithLookup(page: LookupCategoryPage, lookupId: string, patch: { on?: boolean; answeredBy?: LookupRow["answeredBy"] }): LookupCategoryPage {
  const lookups = page.lookups.map((row) => {
    if (row.id !== lookupId) return row;
    const on = patch.on ?? row.on;
    // Turning a lookup on clears what answers it instead.
    const answeredBy = on ? null : patch.answeredBy !== undefined ? patch.answeredBy : row.answeredBy;
    return { ...row, on, answeredBy };
  });
  return { ...page, lookups, category: { ...page.category, lookupsOn: lookupsOn(lookups) } };
}

/** The overview's flat list after a lookup's switch, so P9's Off tab and counts follow. */
export function overviewWithLookup(overview: LookupsOverview, lookupId: string, on: boolean): LookupsOverview {
  const item = overview.lookups.find((lookup) => lookup.id === lookupId);
  if (!item || item.on === on) return overview;
  const lookups = overview.lookups.map((lookup) => (lookup.id === lookupId ? { ...lookup, on } : lookup));
  const delta = item.available ? (on ? 1 : -1) : 0;
  return {
    ...overview,
    lookups,
    categories: overview.categories.map((category) => (category.id === item.category ? { ...category, lookupsOn: Math.max(0, category.lookupsOn + delta) } : category)),
  };
}

/** The category page after a team folder's switch. */
export function pageWithTeam(page: LookupCategoryPage, teamId: string, on: boolean): LookupCategoryPage {
  return { ...page, teams: page.teams.map((team): TeamLookupRow => (team.teamId === teamId ? { ...team, on } : team)) };
}

/** P11's menu: the suggested accounts first, then the others, each once. */
export function answererOptions(answerers: { suggested: Answerer[]; others: Answerer[] }): Answerer[] {
  const seen = new Set<string>();
  const options: Answerer[] = [];
  for (const answerer of [...answerers.suggested, ...answerers.others]) {
    if (seen.has(answerer.accountId)) continue;
    seen.add(answerer.accountId);
    options.push(answerer);
  }
  return options;
}

/** The share of the cap spent, 0 to 1, for the bar (null without a cap). */
export function capShare(cap: LookupsOverview["cap"]): number | null {
  if (cap.monthlyCapCents === null || cap.monthlyCapCents <= 0) return null;
  return Math.min(1, Math.max(0, cap.spentCents / cap.monthlyCapCents));
}

/** The smallest and largest cap the API takes, in cents ($1 to $100,000). */
export const CAP_MIN_CENTS = 100;
export const CAP_MAX_CENTS = 10_000_000;

/** Platforms to draw, at most `max`, and how many more ("+2"). */
export function platformsShown<T>(platforms: readonly T[], max: number): { shown: T[]; more: number } {
  if (platforms.length <= max) return { shown: [...platforms], more: 0 };
  return { shown: platforms.slice(0, max), more: platforms.length - max };
}

/** The side panel's Lookups count (contracts/lookups.md, "Side panel"): lookups on and available, not categories. */
export function navCount(overview: Pick<LookupsOverview, "categories" | "lookups">): number {
  const categories = categoryMap(overview);
  return overview.lookups.filter((lookup) => lookup.available && !isOff(lookup, categories)).length;
}
