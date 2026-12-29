import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { vi } from "vitest";
import type { StorageNode } from "@/lib/storage/types";
import type { Team } from "@/lib/api/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import type { TaskSummary } from "@/features/tasks/types";
import type { Source } from "@/features/sources/api";
import type { FilesTreeScope } from "../explorer";

/*
 * The side panel's real file tree, drawn once with a row of every sort in it: team folders, a
 * project, tasks, a design, a skill, memory, a code repo, a database, files, From chats and the
 * Plugins row.
 */

const WORKSPACE = { id: "ws_tree", role: "owner", slug: "acme", name: "Acme" } as const;
const ME = { user: { id: "u_alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [WORKSPACE], activeWorkspaceId: WORKSPACE.id };
/** A private root's id is a version-8 UUID. */
export const PRIVATE = "0b9c6c1e-0000-8000-8000-0000000000a1";

const team = (id: string, name: string, icon: string, color: Team["color"], more: Partial<Team> = {}): Team =>
  ({ id: `t-${id}`, name, key: name.slice(0, 3).toUpperCase(), color, icon, customIcon: null, rootId: id, isGeneral: false, memberCount: 4, isMember: true, ...more }) as Team;

const TEAMS = [
  team("general", "General", "home", "indigo", { isGeneral: true }),
  team("marketing", "Marketing", "megaphone", "magenta"),
  team("engineering", "Engineering", "code", "violet"),
  team("studio", "Studio", "design", "orange", { customIcon: "icon:of-leaf:teal" }),
];

/** The folder or file at `path`: its id is the path, its folder the path before the last name. */
function at(root: string, path: string, more: Partial<StorageNode> = {}): StorageNode {
  const names = path.split("/").slice(1);
  const name = names[names.length - 1]!;
  const parent = names.length > 1 ? (names.length > 2 ? `/${names.slice(0, -1).join("/")}` : root) : null;
  return node({ id: names.length > 1 ? path : root, name, path, parentId: parent, rootId: root, mediaType: null, ...more });
}

export const TREE = loadTree(
  emptyTree,
  fullTree([
    at("general", "/General"),
    at("general", "/General/MEMORY.md"),
    at("general", "/General/Welcome.md"),
    at("marketing", "/Marketing"),
    at("marketing", "/Marketing/projects"),
    at("marketing", "/Marketing/projects/Spring launch"),
    at("marketing", "/Marketing/projects/Spring launch/project.md"),
    at("marketing", "/Marketing/projects/Spring launch/tasks"),
    at("marketing", "/Marketing/projects/Spring launch/tasks/MKT-1.md"),
    at("marketing", "/Marketing/projects/Spring launch/tasks/MKT-2.md"),
    at("marketing", "/Marketing/tasks"),
    at("marketing", "/Marketing/Campaigns"),
    at("marketing", "/Marketing/Campaigns/Q1 budget.xlsx"),
    at("marketing", "/Marketing/Homepage"),
    at("marketing", "/Marketing/Homepage/design.json"),
    at("marketing", "/Marketing/Write a post"),
    at("marketing", "/Marketing/Write a post/SKILL.md"),
    at("marketing", "/Marketing/Brief.docx"),
    at("marketing", "/Marketing/Launch photo.png"),
    at("marketing", "/Marketing/Picked.pdf"),
    at("engineering", "/Engineering"),
    at("engineering", "/Engineering/web"),
    at("engineering", "/Engineering/setup.sh"),
    at("studio", "/Studio"),
    at(PRIVATE, "/Private"),
    at(PRIVATE, "/Private/Notes.md"),
    at(PRIVATE, "/Private/Trips"),
  ]),
);

// The app never renders on a server, so most of its stores name no server snapshot, which a static
// render asks for: here they give the one they have.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useSyncExternalStore: typeof react.useSyncExternalStore = (subscribe, snapshot, server) => react.useSyncExternalStore(subscribe, snapshot, server ?? snapshot);
  return { ...react, useSyncExternalStore };
});
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
  useRouterState: () => true,
}));
vi.mock("@/shell/use-open-item", () => ({ useOpenItem: () => ({ open: () => undefined }) }));
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => TREE,
}));

const { ActiveWorkspaceContext } = await import("@/lib/api/use-workspace");
const { queryKeys } = await import("@/lib/api/queries");
const { WorkspaceRuntimeProvider } = await import("@/shell/runtime/workspace-runtime");
const { githubKeys } = await import("@/features/github/api");
const { iconKeys } = await import("@/features/icons/queries");
const { sourceKeys } = await import("@/features/sources/api");
const { tasksQuery } = await import("@/features/tasks/queries");
const { FilesTree } = await import("../explorer");
const { filesStore } = await import("../files-store");

filesStore(WORKSPACE.id).expand(["general", "marketing", "/Marketing/projects/Spring launch", "/Marketing/projects/Spring launch/tasks", "/Marketing/Campaigns", "engineering", "studio"]);

/** The name and the icon of each row of a drawn tree, from the top. */
export function rowsOf(html: string): { name: string; icon: string }[] {
  const row = /<span data-slot="tree-icon"[^>]*>(.*?)<\/span><span data-slot="tree-label"[^>]*>(.*?)<\/span>(?:<span data-slot="tree-|<\/div>)/g;
  return [...html.matchAll(row)].map(([, icon, label]) => ({ name: label!.replace(/(?:<[^>]+>)+/g, " ").trim(), icon: icon! }));
}

/** The markup of `children` inside the app, with its data already read, or all but the teams: they are on their way, or didn't come. */
export function draw(children: ReactNode, { teamsLoading = false, teamsFailed = false } = {}): string {
  // What failed stays failed when it is drawn: nothing asks again here.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  if (teamsFailed) client.getQueryCache().build(client, { queryKey: queryKeys.teams(WORKSPACE.id) }).setState({ status: "error", error: new Error("No answer"), errorUpdateCount: 1, fetchStatus: "idle" });
  else if (!teamsLoading) client.setQueryData(queryKeys.teams(WORKSPACE.id), TEAMS);
  client.setQueryData(iconKeys.map(WORKSPACE.id), new Map([["/Marketing/Picked.pdf", "icon:of-star:red"]]));
  client.setQueryData(sourceKeys.all(WORKSPACE.id), [{ id: "s1", name: "Orders", status: "ready", tables: 2, folder: { teamId: "t-engineering", name: "Engineering", rootId: "engineering" } } as Source]);
  client.setQueryData(githubKeys.mounts(WORKSPACE.id), [{ id: "m1", teamId: "t-engineering", path: "/Engineering/web", name: "web", repo: "acme/web", defaultBranch: "main", status: "connected" }]);
  // MKT-1's status is known, MKT-2's isn't yet.
  client.setQueryData(tasksQuery(WORKSPACE.id, {}).queryKey, [{ id: "MKT-1", nodeId: null, path: "/Marketing/projects/Spring launch/tasks/MKT-1.md", status: "in_progress" } as TaskSummary]);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext.Provider, { value: { me: ME, workspace: WORKSPACE } }, children)));
}

/** The tree's markup. */
export const drawTree = (scope: FilesTreeScope, facts?: Parameters<typeof draw>[1]): string =>
  draw(createElement(WorkspaceRuntimeProvider, { workspaceId: WORKSPACE.id, children: createElement(FilesTree, { scope }) }), facts);
