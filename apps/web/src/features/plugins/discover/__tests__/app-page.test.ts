import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, ALEX, appAt, GLOBEX, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { taskKeys } from "@/features/tasks/queries";
import { queryKeys } from "@/lib/api/queries";
import { SLACK_ACCOUNT } from "../../__tests__/fixtures";
import { pluginKeys } from "../../api";
import { nextApps } from "../../more-to-connect";
import type { Account, AppPage as AppPageData, CatalogEntry, Plugin, PluginRequest } from "../../types";
import { AppPage, anotherAccount, pageRequest } from "../app-page";
import { CATALOG, HUBSPOT_PAGE, HUBSPOT_REQUEST, PEOPLE, TEAMS } from "../fixtures";

/*
 * An app's page, as an owner of the workspace gets it (Acme) and as a member does (Blue Fern): with an
 * account it is that account's, without one it says what agents could do and has the one way to get there.
 */

let search: Record<string, unknown> = {};
let params: { provider?: string } = {};
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useParams: () => params,
  useSearch: () => search,
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
}));

beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => {
  vi.unstubAllGlobals();
  search = {};
});

const hubspot = (id: string, name: string, over: Partial<Account> = {}): Account => ({ ...SLACK_ACCOUNT, id, provider: "hubspot", providerName: "HubSpot", name, handle: name.toLowerCase(), ...over });

interface Shown {
  who?: "owner" | "member";
  app?: AppPageData;
  accounts?: Account[];
  catalog?: typeof CATALOG;
}

async function page({ who = "owner", app = { ...HUBSPOT_PAGE, requests: [] }, accounts = [], catalog = CATALOG }: Shown = {}): Promise<string> {
  const workspace = who === "owner" ? ACME : GLOBEX;
  const provider = app.entry.provider;
  const shown = await appAt(`/w/${who === "owner" ? "acme" : "blue-fern"}/plugins/discover/${provider}`);
  const { queryClient } = shown;
  queryClient.setQueryData(queryKeys.teams(workspace), TEAMS);
  queryClient.setQueryData(taskKeys.projects(workspace), []);
  queryClient.setQueryData(pluginKeys.catalog(workspace), catalog);
  queryClient.setQueryData(pluginKeys.list(workspace), accounts as Plugin[]);
  queryClient.setQueryData(pluginKeys.app(workspace, provider, true), app);
  for (const account of accounts) queryClient.setQueryData(pluginKeys.account(account.id), account);
  params = { provider };
  return shown.drawn(createElement(AppPage));
}

const words = (html: string) => html.replace(/<[^>]*>/g, "\n").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").split(/\n+/).map((each) => each.trim()).filter(Boolean);
const heading = (html: string) => /<h1[^>]*>([^<]+)<\/h1>/.exec(html)?.[1];
const mine = (over: Partial<CatalogEntry> = {}): CatalogEntry => ({ ...HUBSPOT_PAGE.entry, requested: { open: 0, teams: [], mine: false, by: [] }, ...over });

describe("an app without an account", () => {
  it("says what agents could do, by the rules a new account starts with, and has one filled button", async () => {
    const html = await page();
    const said = words(html);
    expect(heading(html)).toBe("HubSpot");
    expect(said).toEqual(expect.arrayContaining(["CRM and marketing", "355 tools", "Connect", "What agents can do", "The rules a new account starts with. Whoever connects it can change them.", "Find contacts and companies", "Always allow", "Create and update contacts", "Ask first", "Blocked"]));
    // The first three of each kind, and the rest behind "See all".
    expect(said).toContain("See all");
    expect(said).not.toContain("Read lists");
    expect(said).not.toContain("Change lists");
    // Nobody can change a rule of what isn't there.
    expect(html).not.toMatch(/aria-label="[^"]*: Ask first"/);
  });

  it("calls a changing tool that needs nobody's yes in Auto alone what it is", async () => {
    const drafts = { ...HUBSPOT_PAGE, requests: [], apis: { reads: { total: 0, rule: "allowed" as const, items: [] }, changes: { total: 1, rule: "allowed" as const, items: [{ api: "hubspot.notes.draft", title: "Write a draft", rule: "allowed" as const }] } } };
    const said = words(await page({ app: drafts }));
    expect(said).toContain("Allow in Auto");
    expect(said).not.toContain("Always allow");
    // One kind of action, one list.
    expect(said).not.toContain("Reads");
  });

  it("says how people connect it, what it can answer, who made it and what it costs", async () => {
    const said = words(await page()).join(" ");
    for (const fact of ["One shared account, or each person signs in. Signs in on HubSpot's own page.", "Look up a company and Look up a person , for free.", "Built-in Lookups › Lead gen", "Added and checked by Otterflo", "Sales/CRM", "Free with your HubSpot plan"]) expect(said).toContain(fact);
  });

  it("lets a member connect their own, or ask for one the team shares", async () => {
    const said = words(await page({ who: "member", app: { ...HUBSPOT_PAGE, entry: mine(), requests: [] } }));
    expect(said).toEqual(expect.arrayContaining(["Ask an admin", "Connect yours"]));
    const asked = await page({ who: "member", app: { ...HUBSPOT_PAGE, entry: mine({ requested: { open: 1, teams: [], mine: true, by: [] } }), requests: [] } });
    expect(asked).toMatch(/<button[^>]*disabled=""[^>]*>Asked</);
  });

  it("offers only what helps where the workspace doesn't allow it", async () => {
    const app = { ...HUBSPOT_PAGE, entry: mine({ allowed: false }), requests: [] };
    const owner = words(await page({ app }));
    expect(owner).toEqual(expect.arrayContaining(["Not allowed in this workspace", "Allow it"]));
    expect(owner).not.toContain("Connect");
    const member = words(await page({ who: "member", app }));
    expect(member).toContain("Ask for it");
    expect(member).not.toContain("Connect yours");
  });

  it("sends a server admin to the link, and says why where nobody here can do anything", async () => {
    const locked = { ...HUBSPOT_PAGE, entry: mine({ available: false, reason: "not_linked" }), requests: [] };
    expect(words(await page({ app: locked, catalog: { ...CATALOG, cloud: { mode: "self_hosted", ready: false, canLink: true } } }))).toEqual(expect.arrayContaining(["Needs Otterflo Cloud", "Link this server"]));
    const review = { ...HUBSPOT_PAGE, entry: mine({ available: false, reason: "in_review" }), requests: [] };
    const said = words(await page({ app: review }));
    expect(said).toContain("In review");
    expect(said).not.toContain("Connect");
  });
});

describe("somebody asked for the app", () => {
  it("shows who, for which team folder and why, with the answer for who may give it", async () => {
    const said = words(await page({ app: HUBSPOT_PAGE }));
    expect(said.join(" ")).toContain("Sam Taylor asked for HubSpot in Marketing");
    expect(said).toEqual(expect.arrayContaining(["“So the weekly report agent can pull deal stages and campaign results.”", "Decline", "Approve"]));
  });

  it("tells who asked that it was declined", async () => {
    const declined: PluginRequest = { ...HUBSPOT_REQUEST, requestedBy: { userId: ALEX, name: "Alex Morgan" }, declinedAt: "2026-12-26T09:00:00Z", declinedBy: PEOPLE.dana };
    const said = words(await page({ who: "member", app: { ...HUBSPOT_PAGE, entry: mine(), requests: [declined] } }));
    expect(said.join(" ")).toContain("You asked for HubSpot in Marketing");
    expect(said).toContain("Declined");
    expect(said).not.toContain("Approve");
  });

  it("answers the request the address names, else the newest open one", () => {
    const closed = { ...HUBSPOT_REQUEST, id: "closed", declinedAt: "2026-12-26T09:00:00Z" };
    const open = { ...HUBSPOT_REQUEST, id: "open" };
    expect(pageRequest([closed, open], undefined)?.id).toBe("open");
    expect(pageRequest([closed, open], "closed")?.id).toBe("closed");
    expect(pageRequest([closed], "gone")?.id).toBe("closed");
    expect(pageRequest([], undefined)).toBeNull();
  });
});

describe("an app with accounts", () => {
  const ACCOUNTS = [hubspot("acc-1", "Acme HubSpot"), hubspot("acc-2", "Sales HubSpot")];

  it("is the first account's page, or the one's that the address names", async () => {
    const first = await page({ accounts: ACCOUNTS });
    expect(heading(first)).toBe("Acme HubSpot");
    // The other is behind the name in the top row.
    expect(first).toMatch(/aria-current="page"[\s\S]*Acme HubSpot|aria-haspopup="menu"[\s\S]*Acme HubSpot/);
    search = { account: "acc-2" };
    expect(heading(await page({ accounts: ACCOUNTS }))).toBe("Sales HubSpot");
  });

  it("shows the account before the rest of the app is known, by the name the list has", async () => {
    const shown = await appAt("/w/acme/plugins/discover/hubspot");
    shown.queryClient.setQueryData(pluginKeys.list(ACME), ACCOUNTS as Plugin[]);
    params = { provider: "hubspot" };
    const html = shown.drawn(createElement(AppPage));
    expect(heading(html)).toBe("Acme HubSpot");
    expect(html).toContain('aria-label="Loading the account"');
  });

  it("says so when the one the address names was disconnected, and offers to connect one", async () => {
    search = { account: "acc-1" };
    const said = words(await page({ accounts: [hubspot("acc-1", "Acme HubSpot", { status: "disconnected" })] }));
    expect(said.join(" ")).toContain("Acme HubSpot is disconnected, so agents can’t use it.");
    expect(said).toContain("Connect");
  });
});

describe("one more account of the app", () => {
  const acts = { connect: () => undefined, ask: () => undefined };
  const labels = (entry: CatalogEntry, role: "owner" | "member") => anotherAccount(entry, role, acts).map(({ label, disabled }) => [label, Boolean(disabled)]);

  it("is the owner's to connect, and a member's to have for themselves or to ask for", () => {
    expect(labels(mine({ connected: 1 }), "owner")).toEqual([["Connect another HubSpot", false]]);
    expect(labels(mine({ connected: 1 }), "member")).toEqual([
      ["Connect your own HubSpot", false],
      ["Ask an admin for another", false],
    ]);
    expect(labels(mine({ connected: 1, requested: { open: 1, teams: [], mine: true, by: [] } }), "member")[1]).toEqual(["Asked an admin", true]);
  });

  it("isn't offered where it can't be had", () => {
    expect(labels(mine({ allowed: false }), "owner")).toEqual([]);
    expect(labels(mine({ allowed: false }), "member")).toEqual([]);
    expect(labels(mine({ available: false, reason: "in_review" }), "owner")).toEqual([]);
  });
});

describe("More to connect", () => {
  it("has three that nobody connected, the popular ones first, then a kind of app nobody has yet", () => {
    // Everything popular here is connected but HubSpot. Then come other kinds than chat, projects, files, marketing and payments.
    expect(nextApps(CATALOG, "owner").map((entry) => entry.name)).toEqual(["HubSpot", "Figma", "GitHub"]);
  });

  it("leaves out what can't be connected or isn't allowed", () => {
    const entries = CATALOG.entries.map((entry) => (["hubspot", "figma"].includes(entry.provider) ? { ...entry, allowed: false } : entry));
    const names = nextApps({ ...CATALOG, entries }, "owner").map((entry) => entry.name);
    expect(names).not.toContain("HubSpot");
    expect(names).not.toContain("Figma");
    // Its app is still being reviewed.
    expect(names).not.toContain("Greenhouse");
    expect(nextApps({ ...CATALOG, entries: CATALOG.entries.filter((entry) => entry.connected > 0) }, "owner")).toEqual([]);
  });
});
