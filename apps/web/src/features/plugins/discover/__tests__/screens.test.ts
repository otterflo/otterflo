import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OVERVIEW } from "@/features/lookups/__tests__/fixtures";
import { lookupsCount } from "@/features/lookups/format";
import { navCount } from "@/features/lookups/model";
import { CATALOG, CONNECTED, PEOPLE, TEAMS } from "../fixtures";
import type { ConnectedRow, Plugin } from "../../types";
import { SERVERS } from "../../custom/__tests__/fixtures";

let role: "owner" | "admin" | "member" = "owner";
let search: Record<string, unknown> = {};
let viewer = PEOPLE.alex;

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ to: _to, params: _params, search: _search, activeOptions: _active, ...props }: Record<string, unknown>) => createElement("a", { ...props, href: "#" }),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
  useRouter: () => ({ state: { location: { pathname: "/w/acme/plugins", search: {} }, matches: [] }, subscribe: () => () => undefined }),
  useParams: () => ({ provider: "hubspot" }),
  useSearch: () => search,
  useMatchRoute: () => () => true,
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme Studio", slug: "acme", role, logo: null, color: null },
    me: { user: { id: viewer.userId, name: viewer.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

// It asks in a real chat, of the workspace's own files.
vi.mock("@/features/empty/ask-first", () => ({ AskFirst: ({ words }: { words: string }) => createElement("p", null, words) }));

const { DiscoverPage } = await import("../discover-page");
const { pluginKeys } = await import("../../api");
const { lookupKeys } = await import("@/features/lookups/api");
const { queryKeys } = await import("@/lib/api/queries");
const { mcpKeys } = await import("../../custom/api");

function render(element: ReturnType<typeof createElement>, seed: (client: QueryClient) => void = () => undefined): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(pluginKeys.catalog("ws-1"), CATALOG);
  client.setQueryData(pluginKeys.connected("ws-1"), CONNECTED);
  client.setQueryData(lookupKeys.overview("ws-1"), OVERVIEW);
  client.setQueryData(queryKeys.teams("ws-1"), TEAMS);
  client.setQueryData(pluginKeys.list("ws-1"), ACCOUNTS);
  client.setQueryData(mcpKeys.list("ws-1"), []);
  seed(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const account = (id: string, provider: string, providerName: string, name: string, extra: Partial<Plugin> = {}): Plugin =>
  ({ id, kind: "account", provider, providerName, group: "more", name, handle: null, owner: { kind: "workspace" }, usedBy: [], status: "connected", statusMessage: null, createdBy: PEOPLE.dana, ...extra }) as Plugin;
const EVERY_TEAM = TEAMS.map((team) => ({ teamId: team.id, name: team.name, folder: null }));
/** The accounts behind `CONNECTED`, one of Sam's own and one of Alex's. */
const ACCOUNTS: Plugin[] = [
  account("acct-slack", "slack", "Slack", "Acme workspace", { handle: "acme.slack.example", usedBy: EVERY_TEAM }),
  account("acct-notion", "notion", "Notion", "Acme wiki", { usedBy: [EVERY_TEAM[3]!] }),
  account("acct-hootsuite", "hootsuite", "Hootsuite", "Acme social", { usedBy: EVERY_TEAM }),
  account("acct-stripe", "stripe", "Stripe", "Acme Stripe", { usedBy: [EVERY_TEAM[3]!] }),
  account("acct-alex", "gmail", "Gmail", "Alex's mail", { handle: "alex@acme.example", owner: { kind: "person", ...PEOPLE.alex } }),
];
const SAMS = account("acct-sam", "gmail", "Gmail", "Sam's mail", { handle: "sam@acme.example", owner: { kind: "person", ...PEOPLE.sam } });

/** One part of the page, by its name for screen readers. */
const part = (html: string, name: string) => {
  const from = html.indexOf(`<section aria-label="${name}"`);
  return from < 0 ? "" : html.slice(from, html.indexOf("</section>", from));
};
const titles = (html: string) => [...html.matchAll(/data-connected="[^"]+"[\s\S]*?data-slot="row-control"[^>]*>([^<]+)</g)].map((match) => match[1]!.replace("&#x27;", "'"));

describe("the Plugins page", () => {
  beforeEach(() => {
    role = "owner";
    viewer = PEOPLE.alex;
    search = {};
  });

  it("has its name with how many apps there are, All and Connected, one search, and every app by category", () => {
    const html = render(createElement(DiscoverPage));
    expect(html).toMatch(/<h1[^>]*>Plugins<\/h1>/);
    expect(html).toContain(`>${CATALOG.entries.length} apps<`);
    expect(html).toMatch(/role="radiogroup"[^>]*aria-label="What shows"|aria-label="What shows"[^>]*role="radiogroup"/);
    expect(html).toContain(`placeholder="Search ${CATALOG.entries.length} apps"`);
    expect(html).not.toContain("Discover");
    // One control has every category, wherever there is room for the page.
    expect(html).toContain('aria-label="Category: all of them"');
    // What is popular comes first, and isn't there a second time.
    expect(part(html, "Popular in Acme Studio")).toContain('data-app="slack"');
    expect(part(html, "More apps")).not.toContain('data-app="slack"');
    expect(part(html, "More apps")).toContain('data-app="jira"');
    expect(html.match(/data-app="/g)).toHaveLength(CATALOG.entries.length);
    expect(html).toContain("CRM and marketing · Sam asked");
    expect(html).toContain('aria-label="Connect Jira"');
    expect(html).not.toContain('aria-label="Connect Slack"');
  });

  it("has one number for the lookups, the ones agents can use", () => {
    const html = render(createElement(DiscoverPage));
    expect(part(html, "Built-in Lookups")).toContain(lookupsCount(navCount(OVERVIEW)));
    expect(html).not.toContain("64 lookups");
  });

  it("shows a category's apps alone", () => {
    search = { category: "sales_crm" };
    const html = render(createElement(DiscoverPage));
    expect(html.match(/data-app="[^"]+"/g)).toEqual(['data-app="hubspot"', 'data-app="salesforce"']);
    for (const other of ["Built-in Lookups", "Popular in Acme Studio", "Custom plugins"]) expect(html).not.toContain(`aria-label="${other}"`);
  });

  it("looks through the lookups and the custom plugins too", () => {
    search = { q: "crm" };
    const html = render(createElement(DiscoverPage), (client) => client.setQueryData(mcpKeys.list("ws-1"), SERVERS));
    expect(part(html, "Custom plugins")).toContain("Acme CRM");
    expect(part(html, "Custom plugins")).not.toContain("Weather Desk");
    expect(html.match(/data-app="[^"]+"/g)).toEqual(['data-app="hubspot"', 'data-app="salesforce"']);
  });

  it("offers a way on when nothing is found: asking for the app where someone reads it, else a custom plugin", () => {
    search = { q: "zzz" };
    const hosted = render(createElement(DiscoverPage));
    expect(hosted).toContain("No app like that here");
    expect(hosted).toContain("Request an app");
    const own = render(createElement(DiscoverPage), (client) => client.setQueryData(pluginKeys.catalog("ws-1"), { ...CATALOG, cloud: { ...CATALOG.cloud, mode: "self_hosted" } }));
    expect(own).not.toContain("Request an app");
    expect(own).toContain("Add a custom plugin");
  });

  it("draws 60 apps of thousands, and says how many there are", () => {
    const many = Array.from({ length: 2600 }, (_, index) => ({ ...CATALOG.entries[7]!, provider: `app-${index}`, name: `App ${index}` }));
    const html = render(createElement(DiscoverPage), (client) => client.setQueryData(pluginKeys.catalog("ws-1"), { ...CATALOG, popular: [], entries: many }));
    expect(html.match(/data-app="/g)).toHaveLength(60);
    expect(html).toContain("Show all 2,600");
  });

  it("lists what the workspace added itself, with how each stands", () => {
    const html = part(render(createElement(DiscoverPage), (client) => client.setQueryData(mcpKeys.list("ws-1"), SERVERS)), "Custom plugins");
    for (const name of ["Acme CRM", "Studio Assets", "Weather Desk"]) expect(html).toContain(`>${name}<`);
    expect(html.match(/data-glyph="custom"/g)).toHaveLength(3);
    expect(html).toContain("4 tools");
    for (const stands of ["2 tools changed", "Connected", "Waiting for you"]) expect(html).toContain(stands);
  });
});

describe("what is connected", () => {
  beforeEach(() => {
    role = "owner";
    viewer = PEOPLE.alex;
    search = { tab: "connected" };
  });

  it("has a row for each account by its own name, the workspace's first, then this person's own", () => {
    const html = render(createElement(DiscoverPage));
    expect(titles(part(html, "Shared with the team"))).toEqual(["Google Drive", "Email (IMAP)", "Acme workspace", "Linear", "Acme wiki", "Acme social", "Acme Stripe"]);
    expect(titles(part(html, "Only you"))).toEqual(["Alex's mail"]);
    // Slack goes by the name its account has here; which app it is, and its handle, come after it.
    expect(html).toContain("acme.slack.example");
    expect(html).toContain("Answers Search social posts");
    expect(html).toContain("3 need to sign in again");
    expect(html).toContain("214 this week");
    expect(html).toContain("Not used");
  });

  it("counts the apps and the accounts once all of it is here", () => {
    const second = account("acct-second", "slack", "Slack", "Customer Slack");
    expect(render(createElement(DiscoverPage), (client) => client.setQueryData(pluginKeys.list("ws-1"), [...ACCOUNTS, second]))).toContain(">8 apps, 9 accounts<");
    expect(render(createElement(DiscoverPage), (client) => client.removeQueries({ queryKey: pluginKeys.connected("ws-1") }))).not.toMatch(/>\d+ apps?/);
  });

  it("tells owners and admins whose own accounts there are, as far as the server does, and leads nowhere from there", () => {
    const seed = (client: QueryClient) => client.setQueryData(pluginKeys.list("ws-1"), [...ACCOUNTS, SAMS]);
    const own = part(render(createElement(DiscoverPage), seed), "Other people&#x27;s own");
    expect(own).toContain("Sam Taylor");
    expect(own).not.toContain("sam@acme.example");
    expect(own).not.toContain("<a ");
  });

  it("shows one team folder's when the address names it, then what everyone has", () => {
    search = { tab: "connected", team: TEAMS[3]!.id };
    const html = render(createElement(DiscoverPage));
    expect(html).toMatch(/<h1[^>]*>Connected in Studio<\/h1>/);
    expect(titles(part(html, "Studio"))).toEqual(["Google Drive", "Acme wiki", "Acme Stripe"]);
    // Drive is Engineering's too. The others would only repeat the heading.
    expect(part(html, "Studio").match(/Engineering and Studio/g)).toHaveLength(1);
    expect(part(html, "Studio").match(/>Studio</g)).toHaveLength(1);
    expect(part(html, "Shared with everyone")).not.toContain(">Everyone<");
    expect(titles(part(html, "Shared with everyone"))).toEqual(["Email (IMAP)", "Acme workspace", "Acme social"]);
    expect(html).not.toContain("Alex&#x27;s mail");
  });

  it("offers a menu to whoever can do something about a row", () => {
    const menus = (html: string) => [...html.matchAll(/aria-label="More for ([^"]+)"/g)].map((match) => match[1]!.replace("&#x27;", "'"));
    // Google Drive's is Remind, Stripe's Remove; an app that each person signs in to and nothing is wrong with has none.
    expect(menus(render(createElement(DiscoverPage)))).toEqual(["Google Drive", "Acme workspace", "Acme wiki", "Acme social", "Acme Stripe", "Alex's mail"]);
    role = "member";
    expect(menus(render(createElement(DiscoverPage)))).not.toContain("Google Drive");
  });

  it("says when nothing is connected, and when it can't tell", () => {
    const nothing: ConnectedRow[] = [];
    const empty = render(createElement(DiscoverPage), (client) => {
      client.setQueryData(pluginKeys.list("ws-1"), []);
      client.setQueryData(pluginKeys.connected("ws-1"), nothing);
    });
    expect(empty).toContain("Nothing is connected yet");
    expect(empty).toContain("Sum up my unread email");
    expect(empty).toContain("Browse all apps");
    search = { tab: "connected", q: "no such thing" };
    const none = render(createElement(DiscoverPage));
    expect(none).toContain("Nothing connected by that name");
    expect(none).toContain("Clear search");
    search = { tab: "connected" };
    expect(render(createElement(DiscoverPage), (client) => client.removeQueries({ queryKey: pluginKeys.list("ws-1") }))).toContain('aria-label="Loading what is connected"');
  });
});
