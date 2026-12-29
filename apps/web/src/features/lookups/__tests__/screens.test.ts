import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Popover } from "@otterflo/ui/components/popover";
import { describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { View } from "@/lib/theme/view";
import type { LookupCategoryPage, LookupsOverview } from "../types";
import { categoryPageFrom, mockState, OVERVIEW, SOCIAL_PAGE, TEAM_FOLDERS, WAVE_ONE, waveOneState } from "./fixtures";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children, to, params, search }: { className?: string; children?: ReactNode; to?: string; params?: Record<string, string>; search?: Record<string, string> }) =>
    createElement(
      "a",
      { href: Object.entries(params ?? {}).reduce((path, [key, value]) => path.replace(`$${key}`, value), to ?? "#") + (search && Object.keys(search).length ? `?${new URLSearchParams(search)}` : ""), className },
      children,
    ),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
}));

const { LookupsView } = await import("../lookups-page");
const { LookupCategoryView } = await import("../category-page");
const { LookupCategoryCard } = await import("../category-card");
const { TeamFoldersList } = await import("../team-folders");
const { CapLine } = await import("../cap-line");
const { answerWords } = await import("../answered-by");
const { readCap } = await import("../cap-dialog");
const { backendWords } = await import("../empty-states");
const { glyphFor, inkOn } = await import("../platform-logos");

const active = (view: View): ActiveWorkspace => ({
  me: { user: { id: "u-1", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1", view } as never,
  workspace: { id: "ws-1", name: "Acme Studio", slug: "acme-studio", role: "owner", logo: null, color: null } as never,
});

function render(element: ReturnType<typeof createElement>, { view = "simple", seed }: { view?: View; seed?: (client: QueryClient) => void } = {}): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  seed?.(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext.Provider, { value: active(view) }, element)));
}

const noop = () => undefined;
const count = (html: string, needle: string) => html.split(needle).length - 1;
const words = (html: string) => html.replace(/<[^>]*>/g, "\n").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").split(/\n+/).filter(Boolean);
/** A card with a name, up to the next one. */
const card = (html: string, name: string) => html.slice(html.indexOf(`>${name}<`)).split("</li>")[0]!;

const list = (overview: LookupsOverview, { tab = "all", query = "", canManage = true, owner = true, view }: { tab?: "all" | "off"; query?: string; canManage?: boolean; owner?: boolean; view?: View } = {}) =>
  render(createElement(LookupsView, { overview, tab, query, canManage, onTab: noop, onQuery: noop, onChangeCap: owner ? noop : undefined, onTurnOn: noop }), { view });

const category = (page: LookupCategoryPage, { canManage = true, view }: { canManage?: boolean; view?: View } = {}) =>
  render(createElement(LookupCategoryView, { workspaceId: "ws-1", page, canManage, onCategory: noop, onLookup: noop, onAnswer: noop, onTeam: noop, onNewFolders: noop }), { view });

/** What "Used by …" opens. */
const folders = ({ canManage = true, categoryOff = false, icons }: { canManage?: boolean; categoryOff?: boolean; icons?: Team[] } = {}) =>
  render(
    createElement(
      Popover,
      { open: true },
      createElement(TeamFoldersList, {
        workspaceId: "ws-1",
        category: "Social media",
        teams: SOCIAL_PAGE.teams,
        newTeamFoldersOn: true,
        categoryOff,
        canManage,
        onTeam: noop,
        onNewFolders: noop,
      }),
    ),
    { seed: (client) => icons && client.setQueryData(queryKeys.teams("ws-1"), icons) },
  );

describe("Built-in Lookups", () => {
  it("has a card per category, how many agents can use, and what they cost this month", () => {
    const html = list(OVERVIEW);
    const said = words(html);
    expect(said).toEqual(expect.arrayContaining(["Built-in Lookups", "58 lookups", "All", "Off", "$11.45 of $50 this month", "3,465 calls", "Change cap"]));
    expect(count(html, "data-category=")).toBe(9);
    for (const id of ["search_seo", "social", "lead_gen", "news", "ecommerce", "travel", "finance", "jobs", "government"]) expect(html).toContain(`data-category="${id}"`);
    expect(html).toContain('placeholder="Search lookups"');
    // Every card leads to its category.
    expect(html).toContain('href="/w/$workspace/plugins/lookups/social"');
  });

  it("says on a card how many of its lookups are on, only when some aren't", () => {
    const html = list(OVERVIEW);
    expect(words(card(html, "Search &amp; SEO"))).toContain("16 of 17 on");
    expect(words(card(html, "News"))).toContain("2 lookups");
  });

  it("says who turned a category off and offers to turn it on, once and only there", () => {
    const html = list(OVERVIEW);
    expect(words(card(html, "Government data"))).toEqual(expect.arrayContaining(["Off · by Alex, Dec 10", "Turn on"]));
    expect(html).toContain('aria-label="Turn Government data on"');
    expect(count(html, ">Turn on<")).toBe(1);
  });

  it("has nothing to turn on where the category is on and every lookup in it is off", () => {
    const news = { ...OVERVIEW, categories: OVERVIEW.categories.map((one) => (one.id === "news" ? { ...one, status: "off" as const, lookupsOn: 0 } : one)) };
    const html = card(list(news), "News");
    expect(words(html)).toContain("0 of 2 on");
    expect(html).not.toContain("Turn on");
  });

  it("gives members everything but what would be refused", () => {
    const html = list(OVERVIEW, { canManage: false, owner: false });
    expect(html).not.toContain("Change cap");
    expect(html).not.toContain(">Turn on<");
    expect(html).toContain("Off · by Alex, Dec 10");
    // An admin turns categories on; the cap is the owner's.
    expect(list(OVERVIEW, { owner: false })).toContain(">Turn on<");
    expect(list(OVERVIEW, { owner: false })).not.toContain("Change cap");
  });

  it("adds the lowest price and the month's spend with More detail, and nothing else", () => {
    const said = words(card(list(OVERVIEW, { view: "detailed" }), "Search &amp; SEO"));
    expect(said).toEqual(expect.arrayContaining(["16 of 17 on · from 0.015¢", "$7.31 this month"]));
    expect(words(card(list(OVERVIEW), "Search &amp; SEO")).join(" ")).not.toContain("$7.31");
  });

  it("lists what is off, with why, each leading to its place on its category's page", () => {
    const html = list(OVERVIEW, { tab: "off" });
    expect(words(html)).toEqual(expect.arrayContaining(["5 off", "Check AI visibility", "Search patents", "Off with its category"]));
    expect(count(html, "?lookup=")).toBe(5);
    expect(html).toContain('href="/w/$workspace/plugins/lookups/social?lookup=social_search"');
    expect(html).not.toContain("Coming soon");
  });

  it("says when nothing is off", () => {
    const html = list(WAVE_ONE, { tab: "off" });
    expect(words(html)).toEqual(expect.arrayContaining(["0 off", "Every lookup is on"]));
  });

  it("counts what is still to come on its own card, never at the top", () => {
    const html = list(WAVE_ONE);
    expect(words(html)).toContain("10 lookups");
    expect(count(html, ">Coming soon<")).toBe(6);
    expect(words(card(html, "Social media"))).toEqual(expect.arrayContaining(["11 lookups to come", "Coming soon"]));
  });

  it("finds categories by their sites and lookups by their words, and says when nothing matches", () => {
    expect(count(list(OVERVIEW, { query: "instagram" }), "data-category=")).toBe(1);
    const found = list(OVERVIEW, { query: "brand colors" });
    expect(found).toContain('href="/w/$workspace/plugins/lookups/lead_gen?lookup=company_lookup"');
    const none = list(OVERVIEW, { query: " qqq " });
    expect(words(none)).toEqual(expect.arrayContaining(["No lookup matches “qqq”", "Clear search"]));
    expect(words(list(OVERVIEW, { tab: "off", query: "flights" }))).toContain("No lookup matches “flights”");
  });

  it("says what's missing when the server has no lookup service", () => {
    const html = list({ ...WAVE_ONE, backend: { kind: "none", ready: false, reason: "not_linked", canLink: true } });
    expect(html).toContain("Lookups need Otterflo Cloud or a lookup service of this server&#x27;s own.");
    expect(html).toContain("Link this server");
    expect(backendWords({ kind: "none", ready: false, reason: null, canLink: false })?.link).toBe("ask");
    expect(backendWords({ kind: "cloud", ready: false, reason: "plan_limit", canLink: false })?.title).toBe("This month's allowance is used up");
    expect(backendWords({ kind: "own", ready: true, reason: null, canLink: false })).toBeNull();
  });
});

describe("The cap", () => {
  const line = (cap: LookupsOverview["cap"], onChange?: () => void) => render(createElement(CapLine, { cap, resetsAt: "2027-01-01T00:00:00.000Z", onChange }));

  it("is one line with a small meter in the main color", () => {
    const html = line({ monthlyCapCents: 5000, spentCents: 1162.4511, calls: 3461 }, noop);
    expect(words(html)).toEqual(expect.arrayContaining(["$11.62 of $50 this month", "3,461 calls", "Change cap"]));
    expect(html).toContain('aria-valuenow="23"');
    expect(html).toContain("bg-primary");
    expect(html).not.toContain("bg-destructive");
  });

  it("says what is left near its end, still in the main color", () => {
    const html = line({ monthlyCapCents: 1300, spentCents: 1145, calls: 9 });
    expect(words(html)).toContain("$1.55 left");
    expect(html).not.toContain("bg-destructive");
    expect(html).not.toContain("Change cap");
  });

  it("is red when it is full, with until when lookups are stopped", () => {
    const html = line({ monthlyCapCents: 1000, spentCents: 1145, calls: 9 }, noop);
    expect(words(html)).toEqual(expect.arrayContaining(["At the cap", "Lookups are stopped until", "January 1"].map((part) => expect.stringContaining(part))));
    expect(html).toContain("bg-destructive");
    expect(html).toContain('aria-valuenow="100"');
    expect(html).not.toContain(" left");
  });

  it("says a cap of nothing is full, and no cap without a meter", () => {
    expect(line({ monthlyCapCents: 0, spentCents: 0, calls: 0 })).toContain("At the cap");
    const none = line({ monthlyCapCents: null, spentCents: 1162.4511, calls: 0 }, noop);
    expect(words(none)).toEqual(expect.arrayContaining(["$11.62 this month", "Nothing looked up yet", "No cap", "Set a cap"]));
    expect(none).not.toContain('role="meter"');
  });

  it("takes dollars between $1 and $100,000, or no cap", () => {
    expect(readCap("cap", "$50")).toEqual({ ok: true, cents: 5000 });
    expect(readCap("cap", "12.5")).toEqual({ ok: true, cents: 1250 });
    expect(readCap("none", "anything")).toEqual({ ok: true, cents: null });
    expect(readCap("cap", "0.5")).toEqual({ ok: false, error: "The smallest cap is $1." });
    expect(readCap("cap", "200000")).toEqual({ ok: false, error: "The largest cap is $100,000." });
    expect(readCap("cap", "lots")).toMatchObject({ ok: false });
  });
});

describe("A category", () => {
  it("has its switch, the folders that use it, and each lookup with its price, who answers it and its switch", () => {
    const html = category(SOCIAL_PAGE);
    const said = words(html);
    expect(said).toEqual(expect.arrayContaining(["Social media", "10 of 11 on", "$0.38 this month", "Used by everyone", "What agents can look up", "Look up a profile", "0.1¢ a call"]));
    expect(count(html, "data-lookup=")).toBe(11);
    // The category's own switch and one for each lookup.
    expect(count(html, 'role="switch"')).toBe(12);
    expect(html).toContain('aria-label="Social media"');
    // Each site by its logo, and by its name for whoever can't see it.
    expect(html).toContain('data-platform="instagram"');
    expect(html).toContain("Instagram, TikTok, Facebook, X, LinkedIn, YouTube, Reddit, Threads");
  });

  it("offers who answers for every lookup, on or off", () => {
    const html = category(SOCIAL_PAGE);
    expect(html).toContain('aria-label="Look up a profile: Answered by Otterflo"');
    expect(html).toContain('aria-label="Search social posts: Answered by Acme"');
    const web = category(categoryPageFrom(mockState(), "search_seo")!);
    expect(web).toContain('aria-label="Check AI visibility: Not answered"');
    // The server takes no account for these two.
    expect(web).not.toContain('aria-label="Search the web: ');
    expect(web).not.toContain('aria-label="Read a web page: ');
    expect(web).toContain("Search the web");
  });

  it("names nobody for a lookup whose app is gone", () => {
    expect(answerWords({ on: false, answeredBy: null })).toBe("Not answered");
    expect(answerWords({ on: true, answeredBy: null })).toBe("Answered by Otterflo");
  });

  it("gives a member words instead of switches, and says who changes them", () => {
    const html = category(SOCIAL_PAGE, { canManage: false });
    const said = words(html);
    const text = html.replace(/<[^>]*>/g, "");
    expect(html).not.toContain('role="switch"');
    expect(said).toContain("Only owners and admins change lookups.");
    // What isn't as it usually is, and nothing where it is.
    expect(count(html, ">Off<")).toBe(1);
    expect(text).toContain("Answered by Acme");
    expect(text).not.toContain("Answered by Otterflo");
    // Who uses it is there to read.
    expect(said).toContain("Used by everyone");
  });

  it("marks lookups without a supplier Coming soon, with nothing to switch and no price", () => {
    const html = category(categoryPageFrom(waveOneState(), "lead_gen")!);
    expect(count(html, ">Coming soon<")).toBe(8);
    expect(count(html, 'data-state="unavailable"')).toBe(8);
    expect(count(html, 'role="switch"')).toBe(5);
    expect(words(html)).toEqual(expect.arrayContaining(["4 lookups", "2¢ a call", "4¢ per match"]));
  });

  it("has no switch and no folders while none of it is there yet", () => {
    const html = category(categoryPageFrom(waveOneState(), "social")!);
    expect(html).not.toContain('role="switch"');
    expect(html).not.toContain("Used by");
    expect(words(html)).toContain("11 lookups to come");
  });

  it("says who turned it off and that agents don't see it, and keeps each lookup's own switch", () => {
    const html = category(categoryPageFrom(mockState(), "government")!);
    const said = words(html);
    expect(said).toEqual(expect.arrayContaining(["Off · by Alex, Dec 10", "Agents don’t see its lookups"]));
    expect(html.match(/<[^>]*role="switch"[^>]*>/g)!.map((tag) => /aria-checked="(\w+)"/.exec(tag)![1])).toEqual(["false", "true", "true"]);
    // The number is what they would be, not what they are.
    expect(said.join(" ")).not.toContain("of 2 on");
  });

  it("adds the sites and how often each ran with More detail", () => {
    const html = category(SOCIAL_PAGE, { view: "detailed" });
    expect(html).toContain('aria-label="Where it looks"');
    for (const name of ["Instagram", "TikTok", "Facebook", "X", "LinkedIn", "YouTube", "Reddit", "Threads"]) expect(html).toContain(`>${name}</li>`);
    expect(words(html)).toContain("9 this month");
    expect(words(category(SOCIAL_PAGE))).not.toContain("9 this month");
  });
});

describe("The team folders that use a category", () => {
  it("lists each with what it used this month and its switch, then what a new one starts with", () => {
    const html = folders();
    expect(words(html)).toEqual(
      expect.arrayContaining(["Team folders that use", "Engineering", "18 calls · $0.07", "Marketing", "Studio", "New team folders start with lookups on"].map((part) => expect.stringContaining(part))),
    );
    expect(count(html, 'role="switch"')).toBe(4);
    expect(html).toContain('aria-label="Social media in Engineering"');
    expect(words(folders({ categoryOff: true }))).toContain("Off everywhere while the category is off.");
  });

  it("draws each folder's own icon, and none for one the workspace's list doesn't have", () => {
    const icons = (known?: Team[]) => [...folders({ icons: known }).matchAll(/data-name="([a-z]+)"/g)].map((match) => match[1]);
    expect(icons(TEAM_FOLDERS)).toEqual(["rocket", "marketing", "shell"]);
    expect(icons(TEAM_FOLDERS.slice(1)).filter((name) => name === "rocket")).toEqual([]);
  });

  it("says On or Off to a member", () => {
    const html = folders({ canManage: false });
    expect(html).not.toContain('role="switch"');
    expect(count(html, ">On<")).toBe(4);
  });
});

describe("A category's card among apps", () => {
  it("is one line, also with More detail", () => {
    const social = OVERVIEW.categories.find((one) => one.id === "social")!;
    for (const view of ["simple", "detailed"] as const) {
      const said = words(render(createElement(LookupCategoryCard, { category: social, compact: true }), { view }));
      expect(said).toEqual(["Social media", "10 of 11 on"]);
    }
    const government = OVERVIEW.categories.find((one) => one.id === "government")!;
    expect(words(render(createElement(LookupCategoryCard, { category: government, compact: true })))).toEqual(["Government data", "Off · by Alex, Dec 10", "Turn on"]);
  });
});

describe("Platform logos", () => {
  const PLATFORMS =
    "open_web google google_trends google_images youtube instagram tiktok x facebook linkedin reddit threads meta amazon walmart ebay etsy target aliexpress tiktok_shop shopify app_store google_play google_maps tripadvisor google_flights google_hotels booking airbnb vrbo yahoo_finance sec polymarket crypto congress news indeed upwork careers google_patents law clinical company_sites".split(
      " ",
    );

  it("has a glyph for every platform of the catalog", async () => {
    const { PLATFORM_GLYPHS } = await import("@/features/plugins/provider-glyphs");
    expect(PLATFORMS).toHaveLength(43);
    expect(PLATFORMS.filter((id) => !PLATFORM_GLYPHS[id])).toEqual([]);
  });

  it("uses neutral letter tiles for brands without a free mark, and a letter for anything unknown", () => {
    for (const id of ["linkedin", "amazon", "walmart"]) expect(glyphFor({ logo: id, name: id }).kind).toBe("letter");
    expect(glyphFor({ logo: "somewhere_new", name: "somewhere" })).toEqual({ kind: "letter", letter: "S" });
  });

  it("draws dark marks on light colors", () => {
    expect(inkOn("#34E0A1")).toBe("#000000");
    expect(inkOn("#FF0000")).toBe("#FFFFFF");
    expect(inkOn("#000000")).toBe("#FFFFFF");
  });
});
