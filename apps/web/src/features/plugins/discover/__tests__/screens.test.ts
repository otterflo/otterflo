import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { OVERVIEW } from "@/features/lookups/__tests__/fixtures";
import { CATALOG, CONNECTED, HUBSPOT_PAGE, HUBSPOT_REQUEST, PEOPLE, TEAMS } from "../fixtures";

let role: "owner" | "admin" | "member" = "owner";
let search: Record<string, unknown> = {};
let viewer = PEOPLE.alex;

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
  useParams: () => ({ provider: "hubspot" }),
  useSearch: () => search,
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme Studio", slug: "acme", role, logo: null, color: null },
    me: { user: { id: viewer.userId, name: viewer.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { DiscoverPage } = await import("../discover-page");
const { AppPage } = await import("../app-page");
const { pluginKeys } = await import("../../api");
const { lookupKeys } = await import("@/features/lookups/api");
const { queryKeys } = await import("@/lib/api/queries");

function render(element: ReturnType<typeof createElement>, seed: (client: QueryClient) => void = () => undefined): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(pluginKeys.catalog("ws-1"), CATALOG);
  client.setQueryData(pluginKeys.connected("ws-1"), CONNECTED);
  client.setQueryData(lookupKeys.overview("ws-1"), OVERVIEW);
  client.setQueryData(queryKeys.teams("ws-1"), TEAMS);
  seed(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

describe("the Plugins page (P16; Discover renamed, P12)", () => {
  it("shows the tabs, every category with its icon, the built-in lookups, Popular and All apps", () => {
    role = "owner";
    search = {};
    const html = render(createElement(DiscoverPage));
    expect(html).toContain('<h1 class="text-[26px] leading-8 font-semibold tracking-[-0.02em] text-foreground">Plugins</h1>');
    expect(html).toContain("The apps your team has connected, and every app you can add. Agents use them under your rules.");
    expect(html).not.toContain("Discover");
    expect(html).toContain("Add a custom plugin");
    expect(html).not.toContain("Add custom MCP");
    // The breadcrumb is just "Plugins", the page itself.
    expect(html).toMatch(/<span class="truncate text-sm text-foreground" aria-current="page">Plugins<\/span><\/div><\/header>/);
    // Every catalog app is Verified (Otterflo adds and checks them): the check alone on the cards.
    expect(html).toContain('aria-label="Verified"');
    expect(html).not.toContain(">Custom<");
    for (const title of ["All apps", "Built-in Lookups", "Communication", "Sales/CRM", "Projects/Tasks", "Files/Documents", "Finance/Accounting", "Data/Analytics", "HR/Recruiting"]) expect(html).toContain(title);
    expect(html.match(/data-category-icon=/g)?.length).toBeGreaterThanOrEqual(14);
    expect(html).toContain("All 50 lookups ›");
    expect(html).toContain("No account needed · paid per call");
    expect(html).toContain("Search &amp; SEO");
    expect(html).toContain("E-commerce");
    expect(html).not.toContain("Job data");
    expect(html).toContain("Active");
    expect(html).toContain("Popular in Acme Studio");
    expect(html).toContain("Requested by Sam");
    expect(html).toContain("· for Marketing");
    expect(html).toContain("9 people signed in");
    expect(html).toContain("Request an app");
    expect(html).toContain("Sort");
  });

  it("hides Request an app off hosted servers, and shows a category's apps alone", () => {
    search = { category: "sales_crm" };
    const html = render(createElement(DiscoverPage), (client) => client.setQueryData(pluginKeys.catalog("ws-1"), { ...CATALOG, cloud: { ...CATALOG.cloud, mode: "self_hosted" } }));
    expect(html).not.toContain("Request an app");
    expect(html).not.toContain("All 50 lookups");
    expect(html).toContain("Salesforce");
    expect(html).not.toContain("Figma");
  });

  it("shows what the team connected on the Connected tab (P15), with Remind and Remove for managers", () => {
    search = { tab: "connected" };
    role = "admin";
    const html = render(createElement(DiscoverPage));
    expect(html).toContain("The apps your team has connected, and every app you can add.");
    expect(html).toContain("3 need to sign in again");
    expect(html).toContain(">Remind<");
    expect(html).toContain("Unused for 30 days");
    expect(html).toContain(">Remove<");
    expect(html).toContain("Answers Search social posts");
    expect(html).toContain("Dana&#x27;s account");
    // A shared account goes by its own name, its provider and handle under it.
    expect(html).toContain(">Acme workspace</span>");
    expect(html).toContain("Slack · acme.slack.example");
    role = "member";
    const member = render(createElement(DiscoverPage));
    expect(member).not.toContain(">Remind<");
    expect(member).not.toContain(">Remove<");
  });

  it("labels catalog apps Verified and an app the workspace added itself Custom on the Connected tab", () => {
    search = { tab: "connected" };
    role = "owner";
    const own: (typeof CONNECTED)[number] = { ...CONNECTED[2]!, provider: "acme-crm", providerName: "Acme CRM", accountIds: ["acct-acme-crm"] };
    const html = render(createElement(DiscoverPage), (client) => client.setQueryData(pluginKeys.connected("ws-1"), [...CONNECTED, own]));
    const rowOf = (provider: string) => html.slice(html.indexOf(`data-provider="${provider}"`), html.indexOf("</div>", html.indexOf(`data-provider="${provider}"`)));
    expect(rowOf("slack")).toContain(">Verified<");
    expect(rowOf("acme-crm")).toContain(">Custom<");
    expect(rowOf("acme-crm")).not.toContain(">Verified<");
  });
});

describe("an app's page (P13)", () => {
  const seed = (client: QueryClient) => client.setQueryData(pluginKeys.app("ws-1", "hubspot", true), HUBSPOT_PAGE);

  it("shows the request with Decline and Approve, what agents can do, and the side column", () => {
    role = "owner";
    viewer = PEOPLE.alex;
    search = {};
    const html = render(createElement(AppPage), seed);
    expect(html).toContain("CRM and marketing · 355 tools · works in chats, agents and routines");
    expect(html).toContain(">Connect");
    expect(html).toContain("Sam Taylor");
    expect(html).toContain(" asked for HubSpot in Marketing");
    expect(html).toContain("&quot;So the weekly report agent can pull deal stages and campaign results.&quot;");
    expect(html).toContain(">Decline<");
    expect(html).toContain(">Approve<");
    expect(html).toContain("184 tools · run on their own by default");
    expect(html).toContain("171 tools · ask a person first by default");
    // Every tool shows, none folded away.
    expect(html).toContain("Find contacts and companies");
    expect(html).toContain("Read lists");
    expect(html).not.toContain("See all");
    expect(html).not.toContain("Show fewer");
    expect(html).toContain("Ask first");
    expect(html).toContain(">Off<");
    expect(html).toContain("One shared account, or each person signs in");
    expect(html).toContain("Signs in on HubSpot&#x27;s own page");
    expect(html).toContain("Look up a company");
    expect(html).toContain("Lookups › Lead gen");
    expect(html).toContain("Free with your HubSpot plan");
  });

  it("lets a member ask an admin, and shows them their own request, declined", () => {
    role = "member";
    viewer = PEOPLE.sam;
    const declined = { ...HUBSPOT_REQUEST, declinedAt: new Date().toISOString(), declinedBy: PEOPLE.alex };
    const html = render(createElement(AppPage), (client) =>
      client.setQueryData(pluginKeys.app("ws-1", "hubspot", true), { ...HUBSPOT_PAGE, entry: { ...HUBSPOT_PAGE.entry, requested: { open: 0, teams: [], mine: false, by: [] } }, requests: [declined] }),
    );
    expect(html).toContain("Ask an admin");
    expect(html).toContain(">You<");
    expect(html).toContain("Declined");
    expect(html).not.toContain(">Approve<");
  });
});
