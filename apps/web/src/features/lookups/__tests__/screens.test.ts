import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { LookupCategoryPage, LookupsOverview } from "../types";
import { answerersFor, categoryPageFrom, mockState, OVERVIEW, SOCIAL_PAGE, WAVE_ONE, waveOneState } from "./fixtures";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children, to, params }: { className?: string; children: ReactNode; to?: string; params?: Record<string, string> }) =>
    createElement("a", { href: Object.entries(params ?? {}).reduce((path, [key, value]) => path.replace(`$${key}`, value), to ?? "#"), className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme Studio", slug: "acme-studio", role: "owner", logo: null, color: null },
    me: { user: { id: "u-1", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { LookupsView } = await import("../lookups-page");
const { LookupCategoryView } = await import("../category-page");
const { LookupCategoryCard } = await import("../category-card");
const { AnsweredByList } = await import("../answered-by-menu");
const { CapCard } = await import("../cap-card");
const { readCap } = await import("../cap-dialog");
const { backendWords } = await import("../empty-states");
const { glyphFor, inkOn } = await import("../platform-logos");
const { lookupKeys } = await import("../api");

function render(element: ReturnType<typeof createElement>, seed?: (client: QueryClient) => void): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  seed?.(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const noop = () => undefined;

const p9 = (overview: LookupsOverview, options: { tab?: "all" | "off"; query?: string; canManage?: boolean; owner?: boolean } = {}) =>
  render(
    createElement(LookupsView, {
      overview,
      tab: options.tab ?? "all",
      query: options.query ?? "",
      canManage: options.canManage ?? true,
      onTab: noop,
      onQuery: noop,
      onChangeCap: options.owner === false ? undefined : noop,
      onTurnOn: noop,
    }),
  );

const p10 = (page: LookupCategoryPage, options: { canManage?: boolean; menuOpenFor?: string } = {}) =>
  render(
    createElement(LookupCategoryView, {
      workspaceId: "ws-1",
      page,
      canManage: options.canManage ?? true,
      menuOpenFor: options.menuOpenFor ?? null,
      onCategory: noop,
      onLookup: noop,
      onAnswer: noop,
      onTeam: noop,
      onNewFolders: noop,
    }),
    (client) => {
      for (const row of page.lookups) client.setQueryData(lookupKeys.answerers("ws-1", row.id), answerersFor(row.id));
    },
  );

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("P9 · Lookups", () => {
  it("shows a box per category, the tabs' counts and the cap", () => {
    const html = p9(OVERVIEW);
    expect(html).toContain(">Lookups<");
    expect(html).toContain("Built-in lookups agents can use without anyone connecting an account.");
    expect(count(html, 'data-slot="lookup-category-card"')).toBe(9);
    expect(html).not.toContain("Generative AI");
    expect(html).toMatch(/All <span[^>]*>64<\/span>/);
    expect(html).toMatch(/Off <span[^>]*>6<\/span>/);
    expect(html).toContain("of a $50 cap this month");
    expect(html).toContain("Change cap");
    expect(html).toContain('placeholder="Search lookups"');
  });

  it("draws each category's own icon, status, logos and numbers", () => {
    const html = p9(OVERVIEW);
    for (const id of ["search_seo", "social", "lead_gen", "news", "ecommerce", "travel", "finance", "jobs", "government"]) {
      expect(html).toContain(`data-category="${id}"`);
    }
    expect(count(html, ">Active<")).toBe(8);
    expect(count(html, ">Inactive<")).toBe(1);
    expect(html).toContain("17 lookups · from 0.015¢");
    expect(html).toContain("16 of 17 on");
    expect(html).toContain("$7.31 this month");
    expect(html).toContain("and the open web");
    expect(html).toContain("Off · by Alex, Dec 10");
    expect(html).toContain(">Turn on<");
    expect(html).toContain('data-platform="instagram"');
    expect(html).toContain(">+4<");
    expect(html).toContain('href="/w/$workspace/plugins/lookups/social"');
  });

  it("gives members everything but the cap and Turn on", () => {
    const html = p9(OVERVIEW, { canManage: false, owner: false });
    expect(html).not.toContain("Change cap");
    expect(html).not.toContain(">Turn on<");
    expect(html).toContain("Off · by Alex, Dec 10");
  });

  it("lists what's off on the Off tab", () => {
    const html = p9(OVERVIEW, { tab: "off" });
    expect(count(html, 'href="/w/$workspace/plugins/lookups/')).toBe(6);
    expect(html).toContain("Check AI visibility");
    expect(html).toContain("Off with its category");
    expect(html).not.toContain("of a $50 cap");
    const none = p9({ ...WAVE_ONE, lookups: WAVE_ONE.lookups.filter((lookup) => lookup.available) }, { tab: "off" });
    expect(none).toContain("Every lookup is on.");
  });

  it("calls a category with nothing available Coming soon", () => {
    const html = p9(WAVE_ONE);
    expect(count(html, ">Coming soon<")).toBe(6);
    expect(html).toContain("None available yet");
  });

  it("searches by platform and says when nothing matches", () => {
    expect(count(p9(OVERVIEW, { query: "instagram" }), 'data-slot="lookup-category-card"')).toBe(1);
    expect(p9(OVERVIEW, { query: "qqq" })).toContain("No lookup matches “qqq”.");
  });

  it("says what's missing when the server has no lookup service", () => {
    const html = p9({ ...WAVE_ONE, backend: { kind: "none", ready: false, reason: "not_linked", canLink: true } });
    expect(html).toContain("Lookups need Otterflo Cloud or a lookup service of this server&#x27;s own.");
    expect(html).toContain("Link this server");
    expect(backendWords({ kind: "none", ready: false, reason: null, canLink: false })?.link).toBe("ask");
    expect(backendWords({ kind: "cloud", ready: false, reason: "plan_limit", canLink: false })?.title).toBe("This month's allowance is used up");
    expect(backendWords({ kind: "own", ready: true, reason: null, canLink: false })).toBeNull();
  });
});

describe("The cap", () => {
  it("reads like the mock with and without a cap", () => {
    const capped = render(createElement(CapCard, { cap: { monthlyCapCents: 5000, spentCents: 1162.4511, calls: 3461 }, onChange: noop }));
    expect(capped).toContain("$11.62");
    expect(capped).toContain("of a $50 cap this month · 3,461 lookups");
    expect(capped).toContain('aria-valuenow="23"');
    const open = render(createElement(CapCard, { cap: { monthlyCapCents: null, spentCents: 1162.4511, calls: 3461 }, onChange: noop }));
    expect(open).toContain("this month · 3,461 lookups");
    expect(open).toContain("Set a cap");
    expect(open).not.toContain('role="meter"');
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

describe("P10 · a category opened", () => {
  it("has its header, platform chips, team folders and lookups", () => {
    const html = p10(SOCIAL_PAGE);
    expect(html).toContain(">Social media<");
    expect(html).toContain("10 of 11 lookups on · $0.38 this month");
    expect(html).not.toContain("Whole category");
    for (const name of ["Instagram", "TikTok", "Facebook", "X", "LinkedIn", "YouTube", "Reddit", "Threads"]) expect(html).toContain(`>${name}</li>`);
    expect(html).toContain("On for everyone by default");
    expect(html).toContain(">Engineering<");
    expect(html).toContain("18 · $0.07");
    expect(html).toContain("New team folders start on");
    expect(count(html, "data-lookup=")).toBe(11);
    expect(html).toContain(">Per call<");
  });

  it("shows the plugin that answers an off lookup instead, with Change", () => {
    const html = p10(SOCIAL_PAGE);
    expect(html).toMatch(/Your <span class="font-medium">Hootsuite<\/span> plugin answers this instead/);
    expect(html).toContain("Change what answers Search social posts instead");
    expect(html).toContain('data-state="off"');
  });

  it("hides Change from members and disables every switch for them", () => {
    const html = p10(SOCIAL_PAGE, { canManage: false });
    expect(html).not.toContain("Change what answers");
    expect(html).toContain("Hootsuite");
    const switches = html.match(/<[^>]*role="switch"[^>]*>/g) ?? [];
    expect(switches.length).toBe(16);
    expect(switches.every((tag) => tag.includes("data-disabled"))).toBe(true);
  });

  it("marks lookups without a supplier Coming soon, switch disabled", () => {
    const leadGen = categoryPageFrom(waveOneState(), "lead_gen")!;
    const html = p10(leadGen);
    expect(count(html, ">Coming soon<")).toBe(8);
    expect(count(html, 'data-state="unavailable"')).toBe(8);
    expect(html).toContain("4 of 12 lookups on");
    expect(html).toContain("2¢");
    expect(html).toContain("4¢ per match");
  });

  it("grays a category that's off and says so", () => {
    const html = p10(categoryPageFrom(mockState(), "government")!);
    expect(html).toContain(">Inactive<");
    expect(html).toContain("Off · by Alex, Dec 10 · agents don&#x27;t see its lookups");
    expect(html).toContain("Off everywhere while the category is off");
  });
});

describe("P11 · what answers instead", () => {
  it("offers Nothing, the plugins that can answer, and Connect another plugin", () => {
    const html = render(createElement(AnsweredByList, { title: "Search social posts", current: "5c1e2d3f-4a5b-4c6d-8e7f-0a1b2c3d4e05", answerers: answerersFor("social_search"), onPick: noop, onConnect: noop }));
    expect(html).toContain("When Search social posts is off");
    expect(html).toContain("Agents use what you pick here instead");
    expect(html).toContain(">Nothing<");
    expect(html).toContain("Agents skip it and say it&#x27;s off");
    // Each account by its own name, its provider under it, and its handle in the tooltip.
    expect(html).toContain(">Acme<");
    expect(html).toContain("Hootsuite · shared account, added by Dana");
    expect(html).toContain('title="Acme sales · acme.example"');
    expect(html.indexOf(">Acme<")).toBeLessThan(html.indexOf(">Acme sales<"));
    expect(html).toContain("Connect another plugin");
  });
});

describe("Discover's compact card (P12)", () => {
  it("shows Built-in, its status and how many are on", () => {
    const social = OVERVIEW.categories.find((category) => category.id === "social")!;
    const html = render(createElement(LookupCategoryCard, { category: social, compact: true }));
    expect(html).toContain("Built-in");
    expect(html).toContain(">Active<");
    expect(html).toContain("· 10 of 11 on");
    expect(html).not.toContain("this month");
    const government = OVERVIEW.categories.find((category) => category.id === "government")!;
    expect(render(createElement(LookupCategoryCard, { category: government, compact: true }))).toContain("· Turn on");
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
