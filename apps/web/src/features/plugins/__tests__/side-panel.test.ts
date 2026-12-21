import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { OVERVIEW } from "@/features/lookups/__tests__/fixtures";
import type { SidePanelSection } from "@/features/side-panel/registry";
import type { CatalogSkill, Skill } from "@/features/skills/types";
import { CATALOG, CONNECTED, TEAMS, TEAM_IDS } from "../discover/fixtures";
import type { TeamPlugin, TeamPlugins } from "../types";
import { PLUGINS } from "./fixtures";
import { SERVERS } from "../custom/__tests__/fixtures";

let role: "owner" | "admin" | "member" = "owner";
let path = "/w/acme/plugins";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children, hash, search }: { className?: string; children: ReactNode; hash?: string; search?: Record<string, unknown> }) =>
    createElement("a", { href: `#${hash ?? ""}${search?.tab ? `?tab=${search.tab}` : ""}`, className }, children),
  useNavigate: () => () => undefined,
  useRouterState: ({ select }: { select: (state: { location: { pathname: string } }) => unknown }) => select({ location: { pathname: path } }),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme Studio", slug: "acme", role, logo: null, color: null },
    me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));
// The frame every activity has, reduced to what this panel puts in it: its pinned rows, then each section's name and rows.
vi.mock("@/features/side-panel/activity-side-panel", async (original) => ({
  ...(await original<typeof import("@/features/side-panel/activity-side-panel")>()),
  ActivitySidePanel: ({ pinned, sections, children }: { pinned: ReactNode; sections: readonly SidePanelSection[]; children?: ReactNode }) =>
    createElement(
      "div",
      null,
      pinned,
      sections.map((section) => createElement("section", { key: section.id, "data-section": section.id }, createElement("h3", null, section.label), createElement(section.Body))),
      children,
    ),
}));

const { PluginsSidePanel, isPluginsPage } = await import("../side-panel");
const { pluginKeys } = await import("../api");
const { lookupKeys } = await import("@/features/lookups/api");
const { navCount } = await import("@/features/lookups/model");
const { runnerKeys } = await import("@/features/runners/api");
const { skillKeys } = await import("@/features/skills/api");
const { queryKeys } = await import("@/lib/api/queries");
const { mcpKeys } = await import("../custom/api");

const teamPlugin = (provider: string, providerName: string): TeamPlugin =>
  ({ provider, providerName, group: "more", mode: "shared", available: true, yourStatus: null, connectedCount: null, memberCount: 4, connectedMembers: [], accounts: [{ id: `acct-${provider}`, handle: "acme", status: "connected", folder: null, connectedBy: null }], connectedBy: null }) as unknown as TeamPlugin;
const teamPlugins = (teamId: string, plugins: TeamPlugin[]): TeamPlugins => ({ teamId, memberCount: 4, canManage: true, plugins, nudges: [] });

const STUDIO = ["hubspot", "figma", "notion", "linear", "github", "slack", "gmail", "stripe"].map((id) => teamPlugin(id, id[0]!.toUpperCase() + id.slice(1)));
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
  client.setQueryData(pluginKeys.catalog("ws-1"), CATALOG);
  client.setQueryData(pluginKeys.connected("ws-1"), CONNECTED);
  client.setQueryData(pluginKeys.list("ws-1"), PLUGINS);
  client.setQueryData(queryKeys.teams("ws-1"), TEAMS);
  client.setQueryData(pluginKeys.team("ws-1", TEAM_IDS.studio), teamPlugins(TEAM_IDS.studio, STUDIO));
  client.setQueryData(pluginKeys.team("ws-1", TEAM_IDS.engineering), teamPlugins(TEAM_IDS.engineering, STUDIO.slice(0, 2)));
  client.setQueryData(pluginKeys.team("ws-1", TEAM_IDS.general), teamPlugins(TEAM_IDS.general, []));
  client.setQueryData(pluginKeys.team("ws-1", TEAM_IDS.marketing), teamPlugins(TEAM_IDS.marketing, STUDIO.slice(0, 6)));
  client.setQueryData(lookupKeys.overview("ws-1"), OVERVIEW);
  client.setQueryData(skillKeys.parts("ws-1", {}), { parts: [{ scope: "workspace", team: null, project: null, skills: SKILLS }] });
  client.setQueryData(skillKeys.catalog("ws-1"), { version: "1", source: "bundled", skills: VERIFIED });
  client.setQueryData(runnerKeys.all("ws-1"), [{ id: "r1", status: "online" }, { id: "r2", status: "offline" }, { id: "r3", status: "online" }]);
  seed(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(PluginsSidePanel)));
}

/** The pinned rows' names and counts, in order. */
function pinned(html: string): string[] {
  const list = html.slice(html.indexOf('aria-label="Pinned"'), html.indexOf("<section"));
  return list
    .split('data-slot="tree-label"')
    .slice(1)
    .map((row) => {
      const label = row.slice(row.indexOf(">") + 1, row.indexOf("<"));
      const count = row.slice(0, row.indexOf('data-slot="tree-row"') < 0 ? undefined : row.indexOf('data-slot="tree-row"')).match(/tabular-nums[^>]*>([^<]+)</)?.[1];
      return count ? `${label} ${count}` : label;
    });
}

/** A group row's markup, by its name. */
const groupRow = (html: string, name: string) => {
  const at = html.indexOf(`data-panel-group="${name.replace(/&/g, "&amp;")}"`);
  return at < 0 ? "" : html.slice(at, html.indexOf("</li>", at));
};

describe("the Plugins side panel (P16)", () => {
  it("pins + Add a custom plugin, Built-in Lookups, Plugins, Skills and Runners, in that order, with their counts", () => {
    role = "owner";
    const html = render();
    const connected = CONNECTED.length;
    const apps = CATALOG.entries.length.toLocaleString("en-US");
    expect(pinned(html)).toEqual(["Add a custom plugin", `Built-in Lookups ${navCount(OVERVIEW)}`, `Plugins ${connected} / ${apps}`, "Skills 3 / 6", "Runners 2 / 3"]);
  });

  it("counts the workspace's custom plugins in Plugins, and draws them as plug tiles in their folders and Shared with everyone", () => {
    role = "owner";
    const html = render((client) => client.setQueryData(mcpKeys.list("ws-1"), SERVERS));
    // Two are on; the third waits for an owner or admin.
    const apps = (CATALOG.entries.length + 2).toLocaleString("en-US");
    expect(pinned(html)[2]).toBe(`Plugins ${CONNECTED.length + 2} / ${apps}`);
    const studio = groupRow(html, "Studio");
    // Studio shows six icons and +4: its custom plugins are in the count.
    expect(studio).toContain(">+4<");
    expect(studio).toMatch(/tabular-nums[^>]*>10</);
    const engineering = groupRow(html, "Engineering");
    expect(engineering.match(/data-glyph="custom"/g)).toHaveLength(1);
    const shared = groupRow(html, "Shared with everyone");
    expect(shared).toContain("Studio Assets");
    expect(shared).toContain('data-glyph="custom"');
  });

  it("leaves out Home, Installed, Connections, Build, Your plugins, Add connection and the per-account rows", () => {
    role = "owner";
    const html = render();
    for (const gone of [">Home<", ">Discover<", ">Installed<", ">Connections<", ">Build<", ">Your plugins<", ">Add connection<", ">Yours<", ">Add a plugin<"]) expect(html).not.toContain(gone);
    expect(html).not.toContain("Each person");
    expect(html.match(/<section/g)?.length).toBe(2);
    expect(html).toContain("<h3>Team Folders</h3>");
    expect(html).toContain("<h3>Workspace</h3>");
  });

  it("shows one row per team folder, General first: its count, at most six 16px icons, then +N, and its plugins page", () => {
    role = "owner";
    const html = render();
    const order = [...html.matchAll(/data-panel-group="([^"]+)"/g)].map((match) => match[1]);
    expect(order).toEqual(["General", "Engineering", "Marketing", "Studio", "Shared with everyone"]);
    const studio = groupRow(html, "Studio");
    expect(studio).toContain('href="#plugins"');
    expect(studio.match(/data-provider-tile|data-slot="provider-tile"|<svg|<img/g)?.length ?? 0).toBeGreaterThan(0);
    expect(studio).toContain(">+2<");
    expect(studio).toMatch(/tabular-nums[^>]*>8</);
    const marketing = groupRow(html, "Marketing");
    expect(marketing).not.toContain(">+");
    expect(marketing).toMatch(/tabular-nums[^>]*>6</);
    const general = groupRow(html, "General");
    expect(general).toContain("No plugins yet");
    expect(general).toMatch(/tabular-nums[^>]*>0</);
  });

  it("shows the workspace as one row, Shared with everyone, with the providers connected for everyone", () => {
    role = "owner";
    const html = render();
    const shared = groupRow(html, "Shared with everyone");
    const providers = new Set(PLUGINS.filter((plugin) => plugin.owner.kind === "workspace").map((plugin) => plugin.provider));
    expect(shared).toMatch(new RegExp(`tabular-nums[^>]*>${providers.size}<`));
    expect(shared).toContain('href="#?tab=connected"');
  });

  it("hides Runners from members, who don't see runners", () => {
    role = "member";
    const html = render();
    expect(pinned(html).map((row) => row.split(" ")[0])).toEqual(["Add", "Built-in", "Plugins", "Skills"]);
    role = "owner";
  });

  it("selects Runners on its pages in the Plugins activity, not on Settings › Runners", () => {
    role = "owner";
    const runnersRow = (html: string) => html.slice(html.lastIndexOf("<div", html.indexOf(">Runners<")), html.indexOf(">Runners<"));
    path = "/w/acme/plugins/runners/alexs-mac-r1";
    expect(runnersRow(render())).toContain('aria-current="page"');
    path = "/w/acme/settings/runners";
    expect(runnersRow(render())).not.toContain('aria-current="page"');
    path = "/w/acme/plugins";
  });

  it("selects Plugins on the Plugins page and an app's page, and on Discover's old address", () => {
    expect(isPluginsPage("/plugins")).toBe(true);
    expect(isPluginsPage("/plugins/discover")).toBe(true);
    expect(isPluginsPage("/plugins/discover/hubspot")).toBe(true);
    expect(isPluginsPage("/plugins/skills")).toBe(false);
    expect(isPluginsPage("/plugins/lookups")).toBe(false);
    expect(isPluginsPage("/plugins/custom/acme-crm-5c1f6a3e2b7d4e8a9f100a1b2c3d4e5f")).toBe(true);
    expect(isPluginsPage("/plugins/custom/new")).toBe(false);
    path = "/w/acme/plugins/skills";
    const html = render();
    const skills = html.slice(html.lastIndexOf("<div", html.indexOf(">Skills<")), html.indexOf(">Skills<"));
    expect(skills).toContain('aria-current="page"');
    path = "/w/acme/plugins";
  });
});
