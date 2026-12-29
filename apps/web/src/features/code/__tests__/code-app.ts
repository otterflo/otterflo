import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { githubKeys } from "@/features/github/api";
import type { RepoMount } from "@/features/github/types";
import type { RunningRow } from "@/features/runs/running";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { compactId } from "@/lib/links";
import { smallDom } from "@/test/small-dom";
import { codeKeys } from "../api";
import type { CodeChange, CodeChanges, ListState } from "../list";

/* Acme's code, and one of Code's pages or its side panel drawn at an address of the app. */

export const APP = "39024067-fca1-4554-aa58-8d0309da4656";
export const SITE = "7912bc85-e79f-4659-afaa-bdbb122d2f4d";
export const CHAT = "68152bb3-8f47-4e2b-b5e9-a6b2f6a98882";
export const APP_SLUG = `acme-app-${compactId(APP)}`;

const team = (id: string, name: string, isGeneral = false) => ({ id, workspaceId: "ws", name, color: "indigo", icon: "people", customIcon: null, isGeneral, rootId: `root-${id}` }) as unknown as Team;
const TEAMS = [team("gen", "General", true), team("dev", "Development"), team("mkt", "Marketing")];

export const repo = (id: string, name: string, over: Partial<RepoMount> = {}): RepoMount => ({ id, name, repo: `acme/${name}`, teamId: "dev", path: `/Development/${name}`, status: "connected", ...over });
export const REPOS = [repo(SITE, "acme-website"), repo(APP, "acme-app")];

export const change = (number: number | null, title: string, over: Partial<CodeChange> = {}): CodeChange => ({
  id: `${APP}:${number}`,
  mountId: APP,
  repo: "acme/acme-app",
  name: "acme-app",
  teamId: "dev",
  nodeId: null,
  number,
  url: number === null ? null : `https://github.com/acme/acme-app/pull/${number}`,
  title,
  state: "open",
  draft: false,
  branch: null,
  ready: null,
  by: { agent: { id: "otterflo", name: "Otterflo" }, person: { userId: "u-alex", name: "Alex Morgan" } },
  chatId: null,
  taskId: null,
  changes: null,
  at: "2026-12-27T08:12:00Z",
  ...over,
});

export const answer = (items: CodeChange[], over: Partial<CodeChanges> = {}): CodeChanges => ({
  items,
  counts: { open: items.length, openCapped: false, merged: 0, byMount: { [APP]: items.length, [SITE]: 0 } },
  nextCursor: null,
  unread: [],
  ...over,
});

export const run = (over: Partial<RunningRow> = {}) =>
  ({ id: "run-1", kind: "chat", title: "Invites", target: { chatId: CHAT }, status: "running", waiting: null, agentName: "Otterflo", startedBy: { userId: "u-alex", name: "Alex Morgan" }, agents: null, ...over }) as unknown as RunningRow;

export interface Known {
  repos?: RepoMount[];
  /** What GitHub's status says, for a workspace without a repository. */
  status?: object;
  changes?: Partial<Record<ListState, CodeChanges>>;
  /** Only those of the first repository. */
  ofApp?: CodeChanges;
  role?: "owner" | "member";
  /** With "More detail" on. */
  view?: "detailed";
  /** More answers of the API's. */
  seed?: (client: QueryClient) => void;
}

const PATHS = ["/code", "/code/open", "/code/merged", "/code/repositories", "/repos/$repo", "/repos/$repo/pulls/$number", "/files/$file"];

/** What somebody sees at an address, with these answers of the API's there already. */
export async function drawAt(path: string, component: () => ReactNode, { repos = REPOS, status, changes = {}, ofApp, role = "owner", view, seed }: Known = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(teamsQuery("ws").queryKey, TEAMS as never);
  client.setQueryData(githubKeys.mounts("ws"), repos);
  if (status) client.setQueryData(githubKeys.status("ws"), status);
  for (const [state, page] of Object.entries(changes)) client.setQueryData(codeKeys.list("ws", state as ListState, null), { pages: [page], pageParams: [null] });
  if (ofApp) client.setQueryData(codeKeys.list("ws", "open", APP), { pages: [ofApp], pageParams: [null] });
  seed?.(client);
  const root = createRootRoute();
  const workspace = createRoute({ getParentRoute: () => root, path: "/w/$workspace" });
  const pages = PATHS.map((address) => createRoute({ getParentRoute: () => workspace, path: address, component }));
  const router = createRouter({ routeTree: root.addChildren([workspace.addChildren(pages)]), history: createMemoryHistory({ initialEntries: [`/w/acme${path}`] }) });
  await router.load();
  const active = {
    me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws", view },
    workspace: { id: "ws", name: "Acme", slug: "acme", role },
  } as unknown as ActiveWorkspace;
  return smallDom(renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: active }, createElement(RouterProvider, { router })))));
}
