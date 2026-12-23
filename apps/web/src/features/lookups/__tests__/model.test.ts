import { describe, expect, it } from "vitest";
import {
  answererOptions,
  capShare,
  isOff,
  lookupsOn,
  offLookups,
  overviewWithLookup,
  pageWithCategoryOn,
  pageWithLookup,
  pageWithTeam,
  navCount,
  platformsShown,
  searchLookups,
  statusFor,
  tabCounts,
  withCategoryOn,
} from "../model";
import { ALEX, categoryPageFrom, ENTRIES, HOOTSUITE, HUBSPOT, mockState, OVERVIEW, SOCIAL_PAGE, TEAMS, WAVE_ONE } from "./fixtures";

describe("The catalog the fixtures follow", () => {
  it("has 9 categories and 64 lookups, no generative AI", () => {
    expect(ENTRIES).toHaveLength(64);
    expect(OVERVIEW.categories).toHaveLength(9);
    expect(new Set(ENTRIES.map((entry) => entry.id)).size).toBe(64);
    expect(ENTRIES.some((entry) => /image_generate|speech_generate|video_generate|transcribe|image_edit/.test(entry.id))).toBe(false);
  });

  it("has 10 lookups the first supplier answers today", () => {
    expect(WAVE_ONE.lookups.filter((lookup) => lookup.available)).toHaveLength(10);
  });
});

describe("P9's tabs", () => {
  it("counts a lookup off by its own switch or its category's: All 64, Off 6", () => {
    expect(tabCounts(OVERVIEW)).toEqual({ all: 64, off: 6 });
    expect(offLookups(OVERVIEW).map((lookup) => lookup.id)).toEqual(["ai_visibility", "social_search", "company_tech", "patent_search", "laws_and_regulations", "clinical_trials"]);
  });

  it("follows a category's switch", () => {
    const categories = new Map([["social", { on: false }]]);
    expect(isOff({ on: true, category: "social" }, categories)).toBe(true);
    expect(isOff({ on: true, category: "news" }, categories)).toBe(false);
  });
});

describe("P9's search", () => {
  it("finds categories by their platforms and lookups by title, summary and category", () => {
    const byPlatform = searchLookups(OVERVIEW, "instagram");
    expect(byPlatform.categories.map((category) => category.id)).toEqual(["social"]);
    expect(byPlatform.lookups).toEqual([]);

    const bySummary = searchLookups(OVERVIEW, "brand colors");
    expect(bySummary.lookups.map((lookup) => lookup.id)).toEqual(["company_lookup"]);
    expect(bySummary.categories.map((category) => category.id)).toEqual(["lead_gen"]);

    expect(searchLookups(OVERVIEW, "flights").lookups.map((lookup) => lookup.id)).toEqual(["flight_search"]);
    expect(searchLookups(OVERVIEW, "  ").categories).toHaveLength(9);
    expect(searchLookups(OVERVIEW, "zzz").categories).toEqual([]);
  });

  it("ignores case and accents", () => {
    expect(searchLookups(OVERVIEW, "TRÁVEL").categories.map((category) => category.id)).toEqual(["travel"]);
    expect(searchLookups(OVERVIEW, "E-COMMERCE").categories.map((category) => category.id)).toEqual(["ecommerce"]);
  });
});

describe("Optimistic switches", () => {
  const now = new Date("2026-12-18T10:00:00.000Z");

  it("turns a category off with who and when, and on again without them", () => {
    const off = withCategoryOn(OVERVIEW, "news", false, ALEX, now);
    const news = off.categories.find((category) => category.id === "news")!;
    expect(news).toMatchObject({ on: false, status: "off", offBy: ALEX, offAt: "2026-12-18T10:00:00.000Z" });
    const on = withCategoryOn(off, "news", true, ALEX, now).categories.find((category) => category.id === "news")!;
    expect(on).toMatchObject({ on: true, status: "active", offBy: null, offAt: null });
  });

  it("calls a category with nothing available Coming soon when it's on", () => {
    expect(statusFor(true, { available: 0, lookupsOn: 0 })).toBe("coming_soon");
    expect(statusFor(false, { available: 3, lookupsOn: 3 })).toBe("off");
  });

  it("clears what answers a lookup when it's turned on, and recounts", () => {
    const on = pageWithLookup(SOCIAL_PAGE, "social_search", { on: true });
    const row = on.lookups.find((one) => one.id === "social_search")!;
    expect(row.on).toBe(true);
    expect(row.answeredBy).toBeNull();
    expect(on.category.lookupsOn).toBe(11);
  });

  it("sets and clears an answerer on a lookup that's off", () => {
    const off = pageWithLookup(SOCIAL_PAGE, "social_followers", { on: false });
    const set = pageWithLookup(off, "social_followers", { answeredBy: { ...HUBSPOT, setBy: ALEX } });
    expect(set.lookups.find((one) => one.id === "social_followers")?.answeredBy?.provider).toBe("hubspot");
    const cleared = pageWithLookup(set, "social_followers", { answeredBy: null });
    expect(cleared.lookups.find((one) => one.id === "social_followers")?.answeredBy).toBeNull();
  });

  it("keeps P9's counts in step with a lookup's switch", () => {
    const next = overviewWithLookup(OVERVIEW, "web_search", false);
    expect(next.categories.find((category) => category.id === "search_seo")?.lookupsOn).toBe(15);
    expect(tabCounts(next).off).toBe(7);
    expect(overviewWithLookup(OVERVIEW, "web_search", true)).toBe(OVERVIEW);
  });

  it("turns a category page off and a team folder off", () => {
    expect(pageWithCategoryOn(SOCIAL_PAGE, false, ALEX, now).category).toMatchObject({ on: false, status: "off", offBy: ALEX });
    const teamId = TEAMS[1]!.teamId;
    expect(pageWithTeam(SOCIAL_PAGE, teamId, false).teams.find((team) => team.teamId === teamId)?.on).toBe(false);
  });

  it("never counts an unavailable lookup as on", () => {
    const government = categoryPageFrom(mockState(), "government")!;
    expect(lookupsOn(government.lookups)).toBe(2);
    expect(lookupsOn([{ on: true, available: false }])).toBe(0);
  });
});

describe("P11 and the rest", () => {
  it("lists suggested answerers first, each once", () => {
    expect(answererOptions({ suggested: [HOOTSUITE], others: [HUBSPOT, HOOTSUITE] }).map((one) => one.provider)).toEqual(["hootsuite", "hubspot"]);
  });

  it("measures the cap", () => {
    expect(capShare({ monthlyCapCents: 5000, spentCents: 1250, calls: 1 })).toBe(0.25);
    expect(capShare({ monthlyCapCents: 1000, spentCents: 1250, calls: 1 })).toBe(1);
    expect(capShare({ monthlyCapCents: null, spentCents: 1250, calls: 1 })).toBeNull();
  });

  it("counts lookups on and available for the side panel", () => {
    expect(navCount(OVERVIEW)).toBe(58);
    expect(navCount(WAVE_ONE)).toBe(10);
  });

  it("shows at most n platforms, then how many more", () => {
    expect(platformsShown([1, 2, 3, 4, 5, 6, 7, 8], 6)).toEqual({ shown: [1, 2, 3, 4, 5, 6], more: 2 });
    expect(platformsShown([1, 2], 6)).toEqual({ shown: [1, 2], more: 0 });
  });
});
