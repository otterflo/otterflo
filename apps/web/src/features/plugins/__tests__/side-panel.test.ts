import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OVERVIEW } from "@/features/lookups/__tests__/fixtures";
import type { SidePanelSection } from "@/features/side-panel/registry";
import type { CatalogSkill, Skill } from "@/features/skills/types";
import { PEOPLE, TEAMS, TEAM_IDS } from "../discover/fixtures";
import type { Plugin } from "../types";
import { GITHUB } from "./fixtures";
import { SERVERS } from "../custom/__tests__/fixtures";

let role: "owner" | "admin" | "member" = "owner";
let viewer = PEOPLE.alex;
let path = "/w/acme/plugins";
let search: Record<string, unknown> = {};

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  // As the app's router fills them in, short enough to read: "/plugins?tab=connected&team=…".
  Link: ({ to, params, search: next, activeOptions: _active, ...props }: { to: string; params?: Record<string, string>; search?: Record<string, unknown> | ((previous: Record<string, unknown>) => Record<string, unknown>); activeOptions?: unknown }) => {
    const query = Object.entries(typeof next === "function" ? next(search) : (next ?? {})).filter(([, value]) => value !== undefined);
    const place = to.replace("/w/$workspace", "").replace(/\$(\w+)/g, (_, name: string) => params?.[name] ?? "");
    return createElement("a", { ...props, href: `${place}${query.length ? `?${query.map(([key, value]) => `${key}=${String(value)}`).join("&")}` : ""}` });
  },
  useNavigate: () => () => undefined,
  useSearch: () => search,
  useMatchRoute: () => () => false,
  useRouterState: ({ select }: { select: (state: { location: { pathname: string } }) => unknown }) => select({ location: { pathname: path } }),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme Studio", slug: "acme", role, logo: null, color: null },
    me: { user: { id: viewer.userId, name: viewer.name, email: "someone@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));
/** A section as the frame draws it: not at all when it has nothing to say. */
function Section({ section }: { section: SidePanelSection }) {
  const shows = section.useVisible?.() ?? true;
  return shows ? createElement("section", { "data-section": section.id }, createElement("h3", null, section.label), createElement(section.Body)) : null;
}
// The frame every activity has, reduced to what this panel puts in it: its pinned rows, then each section's name and rows.
vi.mock("@/features/side-panel/activity-side-panel", async (original) => ({
  ...(await original<typeof import("@/features/side-panel/activity-side-panel")>()),
  ActivitySidePanel: ({ pinned, sections, children }: { pinned: ReactNode; sections: readonly SidePanelSection[]; children?: ReactNode }) =>
    createElement(
      "div",
      null,
      pinned,
      sections.map((section) => createElement(Section, { key: section.id, section })),
      children,
    ),
}));

const { PluginsSidePanel } = await import("../side-panel");
const { pluginKeys } = await import("../api");
const { lookupKeys } = await import("@/features/lookups/api");
const { navCount } = await import("@/features/lookups/model");
const { runnerKeys } = await import("@/features/runners/api");
const { skillKeys } = await import("@/features/skills/api");
const { queryKeys } = await import("@/lib/api/queries");
const { mcpKeys } = await import("../custom/api");

const { mountsQuery } = await import("@/features/github/api");

const team = (id: string) => ({ teamId: id, name: TEAMS.find((each) => each.id === id)!.name, folder: null });
const account = (id: string, provider: string, providerName: string, extra: Partial<Plugin>): Plugin =>
  ({ id, kind: "account", provider, providerName, group: "more", name: id, handle: null, owner: { kind: "workspace" }, usedBy: [], status: "connected", statusMessage: null, createdBy: PEOPLE.alex, ...extra }) as Plugin;

const EVERY_TEAM = Object.values(TEAM_IDS).map(team);
const PLUGINS: Plugin[] = [
  account("Acme Slack", "slack", "Slack", { usedBy: EVERY_TEAM }),
  account("Customer Slack", "slack", "Slack", { usedBy: [team(TEAM_IDS.studio)] }),
  account("Marketing mail", "gmail", "Gmail", { usedBy: [team(TEAM_IDS.marketing)] }),
  ...["hubspot", "figma", "notion", "linear", "stripe", "jira", "zendesk"].map((id) => account(`Studio ${id}`, id, id, { usedBy: [team(TEAM_IDS.studio)] })),
  account("Alex's mail", "gmail", "Gmail", { owner: { kind: "person", ...PEOPLE.alex } }),
  account("Sam's mail", "gmail", "Gmail", { owner: { kind: "person", ...PEOPLE.sam } }),
  GITHUB,
];
const skill = (id: string, catalog: Skill["catalog"] = null) => ({ id, title: id, name: id, catalog }) as unknown as Skill;
const SKILLS = [skill("s1"), skill("s2"), skill("s3", { id: "research-a-company", title: "Research a company", category: "research", version: "1", verified: true })];
const VERIFIED: CatalogSkill[] = ["research-a-company", "plan-a-social-week", "close-the-month", "review-a-pull-request"].map((id) => ({
  id,
  title: id,
  category: "sales",
  summary: "",
  worksWith: [],
  updatedAt: "2026-12-19T00:00:00.000Z",
  added: id === "research-a-company" ? "s3" : null,
}));

function render(seed: (client: QueryClient) => void = () => undefined): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(pluginKeys.connected("ws-1"), []);
  client.setQueryData(pluginKeys.list("ws-1"), PLUGINS);
  client.setQueryData(mcpKeys.list("ws-1"), []);
  client.setQueryData(queryKeys.teams("ws-1"), TEAMS);
  client.setQueryData(mountsQuery("ws-1").queryKey, [{ teamId: TEAM_IDS.engineering, status: "active" }] as never);
  client.setQueryData(lookupKeys.overview("ws-1"), OVERVIEW);
  client.setQueryData(skillKeys.parts("ws-1", {}), { parts: [{ scope: "workspace", team: null, project: null, skills: SKILLS }] });
  client.setQueryData(skillKeys.catalog("ws-1"), { version: "1", source: "bundled", skills: VERIFIED });
  client.setQueryData(runnerKeys.all("ws-1"), [{ id: "r1", status: "online" }, { id: "r2", status: "offline" }, { id: "r3", status: "online" }]);
  seed(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(PluginsSidePanel)));
}

/** The list of plugins didn't come, and nothing is known from before. */
async function renderFailed(): Promise<string> {
  const failed = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  await failed.prefetchQuery({ queryKey: pluginKeys.list("ws-1"), queryFn: () => Promise.reject(new Error("No answer")) });
  failed.setQueryData(queryKeys.teams("ws-1"), TEAMS);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: failed }, createElement(PluginsSidePanel)));
}

/** The rows at the top: each name with its count, in order. */
function pinned(html: string): string[] {
  return html
    .slice(0, html.indexOf("<section"))
    .split(/data-slot="(?:panel-new|panel-row)"/)
    .slice(1)
    .map((row) => {
      const label = row.match(/data-cut=""[^>]*>([^<]+)</)?.[1] ?? "";
      const count = row.match(/data-slot="row-count"[^>]*>(?:<[^>]*>)*([^<]+)</)?.[1];
      return count ? `${label} ${count}` : label;
    });
}

/** One section's markup. */
const section = (html: string, id: string) => {
  const from = html.indexOf(`data-section="${id}"`);
  return from < 0 ? "" : html.slice(from, html.indexOf("</section>", from));
};
/** The names of its rows. */
const rows = (html: string, id: string) => [...section(html, id).matchAll(/<li>[\s\S]*?data-cut=""[^>]*>([^<]+)</g)].map((match) => match[1]!.replace("&#x27;", "'"));
/** A team folder's box, by its name. */
const box = (html: string, name: string) => {
  const boxes = section(html, "teamspaces").split('data-slot="team-box"').slice(1);
  return boxes.find((each) => each.includes(`>${name}<`)) ?? "";
};
const logos = (html: string) => [...html.matchAll(/data-provider="([^"]+)"/g)].map((match) => match[1]);
/** The rows and boxes that say they are where you are. */
const selected = (html: string) => [...html.matchAll(/<(?:a|button|div)[^>]*aria-current="(?:page|true)"[^>]*>[\s\S]*?data-cut=""[^>]*>([^<]+)</g)].map((match) => match[1]!.replace("&#x27;", "'"));

beforeEach(() => {
  role = "owner";
  viewer = PEOPLE.alex;
  path = "/w/acme/plugins";
  search = {};
});

describe("the Plugins side panel", () => {
  it("starts with Add a custom plugin, then Connected, Built-in Lookups, Skills and Runners, each with how much there is", () => {
    // Slack, Gmail, seven of Studio's and GitHub. Sam's own mail isn't Alex's to count.
    expect(pinned(render())).toEqual(["Add a custom plugin", "Connected 10", `Built-in Lookups ${navCount(OVERVIEW)}`, "Skills 3", "Runners 3"]);
    expect(render()).toContain("2 of 3 online");
    const online = render((client) => client.setQueryData(runnerKeys.all("ws-1"), [{ id: "r1", status: "online" }]));
    expect(online).toContain("Computers your agents work on");
  });

  it("says no number until everything is here, so none goes up under your eyes", () => {
    expect(pinned(render((client) => client.removeQueries({ queryKey: pluginKeys.connected("ws-1") })))[1]).toBe("Connected");
    expect(pinned(render((client) => client.removeQueries({ queryKey: pluginKeys.list("ws-1") })))[1]).toBe("Connected");
  });

  it("counts the custom plugins that are on, and draws them in their folders", () => {
    const html = render((client) => client.setQueryData(mcpKeys.list("ws-1"), SERVERS));
    // Two are on; the third waits for an owner or admin.
    expect(pinned(html)[1]).toBe("Connected 12");
    expect(logos(box(html, "Engineering"))).toEqual([`mcp:${SERVERS[0]!.id}`, "github"]);
  });

  it("has a box for each team folder, General first, with the logos of what it has and not everyone, six at most", () => {
    const html = render();
    expect([...section(html, "teamspaces").matchAll(/data-slot="team-box"[\s\S]*?data-cut=""[^>]*>([^<]+)</g)].map((match) => match[1])).toEqual(["General", "Engineering", "Marketing", "Studio"]);
    expect(logos(box(html, "General"))).toEqual([]);
    // Where a repository of the workspace is.
    expect(logos(box(html, "Engineering"))).toEqual(["github"]);
    expect(logos(box(html, "Marketing"))).toEqual(["gmail"]);
    expect(box(html, "Marketing")).toContain("Gmail: Marketing mail");
    expect(logos(box(html, "Studio"))).toHaveLength(6);
    expect(box(html, "Studio")).toContain(">+2<");
  });

  it("filters what is connected by a click on a box, and shows everything again by a second one", () => {
    expect(box(render(), "Studio")).toContain(`href="/plugins?tab=connected&amp;team=${TEAM_IDS.studio}"`);
    search = { tab: "connected", team: TEAM_IDS.studio };
    const html = render();
    expect(box(html, "Studio")).toContain('href="/plugins?tab=connected"');
    expect(selected(html)).toEqual(["Studio"]);
  });

  it("lists under Shared with everyone only what everyone can use, each by its own name", () => {
    expect(rows(render(), "workspace")).toEqual(["Acme Slack", "github.com/acme"]);
    // Nothing for everyone: no name over nothing.
    expect(render((client) => client.setQueryData(pluginKeys.list("ws-1"), [PLUGINS[1]]))).not.toContain("Shared with everyone");
  });

  it("lists a person's own under Private, and never somebody else's, for an owner too", () => {
    expect(rows(render(), "yours")).toEqual(["Alex's mail"]);
    expect(render()).not.toContain("Sam&#x27;s mail");
    viewer = PEOPLE.sam;
    expect(rows(render(), "yours")).toEqual(["Sam's mail"]);
    viewer = PEOPLE.dana;
    expect(render()).not.toContain("Private");
  });

  it("says in red which account needs someone to sign in again", () => {
    const html = render((client) => client.setQueryData(pluginKeys.list("ws-1"), [{ ...PLUGINS[0]!, status: "needs_reconnect" }]));
    expect(section(html, "workspace")).toMatch(/data-tone="red"[^>]*>[\s\S]*?Sign in again/);
  });

  it("says when it can't tell what is connected, and offers to try again", async () => {
    const html = await renderFailed();
    expect(section(html, "workspace")).toContain("Try again");
    expect(pinned(html)[1]).toBe("Connected");
  });

  it("hides Runners from members, who don't see runners", () => {
    role = "member";
    expect(pinned(render()).map((row) => row.split(" ")[0])).toEqual(["Add", "Connected", "Built-in", "Skills"]);
  });

  it("shows a member only the team folders they are in", () => {
    role = "member";
    expect(section(render(), "teamspaces")).not.toContain(">Marketing<");
  });
});

describe("where you are", () => {
  it("is Connected on that list, and nothing among all apps, on the policy or on an app that isn't connected", () => {
    search = { tab: "connected" };
    expect(selected(render())).toEqual(["Connected"]);
    search = {};
    expect(selected(render())).toEqual([]);
    path = "/w/acme/plugins/policy";
    expect(selected(render())).toEqual([]);
    path = "/w/acme/plugins/discover/quickbooks";
    expect(selected(render())).toEqual([]);
  });

  it("is an account's own row on its page, and Connected for one that has no row here", () => {
    path = "/w/acme/plugins/discover/slack";
    search = { account: "Acme Slack" };
    expect(selected(render())).toEqual(["Acme Slack"]);
    search = { account: "Customer Slack" };
    expect(selected(render())).toEqual(["Connected"]);
    path = "/w/acme/plugins/github";
    search = {};
    expect(selected(render())).toEqual(["github.com/acme"]);
  });

  it("is Runners on its pages in the Plugins activity, not on Settings › Runners", () => {
    path = "/w/acme/plugins/runners/alexs-mac-r1";
    expect(selected(render())).toEqual(["Runners"]);
    path = "/w/acme/settings/runners";
    expect(selected(render())).toEqual([]);
  });

  it("is Skills, Built-in Lookups or Add a custom plugin on theirs", () => {
    path = "/w/acme/plugins/skills";
    expect(selected(render())).toEqual(["Skills"]);
    path = "/w/acme/plugins/lookups/social";
    expect(selected(render())).toEqual(["Built-in Lookups"]);
    path = "/w/acme/plugins/custom/new";
    expect(selected(render())).toEqual(["Add a custom plugin"]);
  });
});
