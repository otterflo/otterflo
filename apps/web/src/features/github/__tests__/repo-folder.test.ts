import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { StorageNode } from "@/lib/storage/types";
import { emptyTree, loadTree, type TreeState } from "@/lib/tree/tree-state";
import type { RepoBranch, RepoMount, RepoPull, RepoTree } from "../types";
import type { PullList } from "../pull-list/types";

const author = { id: "u1", name: "Alex Morgan", agent: null } as unknown as StorageNode["updatedBy"];
const node = (id: string, parentId: string | null, name: string, path: string): StorageNode => ({
  id,
  parentId,
  rootId: "dev",
  kind: "folder",
  name,
  path,
  updatedAt: "2026-11-25T10:00:00Z",
  updatedBy: author,
});
const tree: TreeState = loadTree(emptyTree, {
  full: true,
  cursor: "1",
  removed: [],
  nodes: [
    node("dev", null, "Development", "/Development"),
    node("web", "dev", "web", "/Development/web"),
    node("tasks", "dev", "Tasks", "/Development/Tasks"),
  ],
});

// The address's search: the repo page's tab (`?tab=pulls`) is read from it.
const address: { search: Record<string, unknown> } = { search: {} };
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useSearch: () => address.search,
}));
vi.mock("@/shell/use-open-item", () => ({
  useOpenItem: () => ({ href: (item: { number: number }) => `/w/acme/repos/acme-web-m1/pulls/${item.number}`, open: () => undefined }),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({ workspace: { id: "ws_1", name: "Acme", role: "owner" }, me: "u1" }),
}));
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => tree,
}));

const { githubKeys } = await import("../api");
const { ApiError } = await import("@/lib/http/errors");
const { DEFAULT_PULL_FILTERS, pullListKeys } = await import("../pull-list/api");
const { repoFolders, viewedRef } = await import("../repo-folders");
const { branchNote, branchRows, isNewMount, RepoFolderView } = await import("../repo-view");
const { dropLabel, intoRepoTask, RepoDropForm } = await import("../repo-drop-dialog");
const { Dialog } = await import("@otterflo/ui/components/dialog");
const { codeTabId } = await import("../format");
const { tokenize } = await import("../highlight");

const now = new Date("2026-11-27T12:00:00Z");
const mount: RepoMount = {
  id: "m1",
  teamId: "t-dev",
  path: "/Development/web",
  name: "web",
  repo: "acme/web",
  defaultBranch: "main",
  status: "connected",
  createdBy: { userId: "u1", name: "Alex Morgan" },
  createdAt: "2026-11-20T10:00:00Z",
};
const pulls: RepoPull[] = [
  {
    number: 482,
    url: "https://github.com/acme/web/pull/482",
    title: "Add CSV export to orders",
    branch: "otterflo/ENG-12-csv-export",
    by: { name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } },
    task: { id: "ENG-12", title: "Add CSV export to orders" },
    checks: [{ name: "tests", status: "completed", conclusion: "failure", url: null }],
  },
  {
    number: 479,
    url: "https://github.com/acme/web/pull/479",
    title: "Fix rounding in the cart total",
    branch: "sam/cart-rounding",
    by: { name: "Sam Taylor", agent: null },
    task: null,
    checks: [{ name: "tests", status: "completed", conclusion: "success", url: null }],
  },
];
const files: RepoTree = {
  ref: "main",
  path: "",
  lastCommit: { message: "Fix rounding in the cart total", author: "Sam Taylor", date: "2026-11-27T10:00:00Z" },
  entries: [
    { name: ".github", path: ".github", kind: "folder", lastCommit: { message: "Run tests on every pull request", date: "2026-10-30T10:00:00Z" } },
    { name: "package.json", path: "package.json", kind: "file", lastCommit: { message: "Update the payments library", date: "2026-11-20T10:00:00Z" } },
  ],
};
const pullList: PullList = {
  items: [
    {
      number: 482,
      title: "Add CSV export to orders",
      url: "https://github.com/acme/web/pull/482",
      state: "open",
      draft: false,
      branch: "otterflo/ENG-12-csv-export",
      baseBranch: "main",
      author: { login: "otterflo[bot]", name: null, avatarUrl: null, kind: "bot" },
      openedFor: { userId: "u1", name: "Alex Morgan" },
      checks: { state: "failed", total: 3, passed: 2, failed: 1, running: 0 },
      review: "review_required",
      comments: 3,
      createdAt: "2026-11-27T09:00:00Z",
      updatedAt: "2026-11-27T10:00:00Z",
    },
  ],
  total: 132,
  offset: 0,
  pageSize: 25,
  prevCursor: null,
  nextCursor: "next",
  counts: { open: 132, closed: 1204 },
  views: { all: 132, review: 6, mine: 9, agents: 87, failing: 4 },
  viewer: { login: "alexmorgan", needsReconnect: false },
};
const branches: RepoBranch[] = [
  { name: "main", default: true, task: null, pullRequest: null },
  { name: "otterflo/ENG-12-csv-export", default: false, task: { id: "ENG-12", title: "Add CSV export to orders" }, pullRequest: { number: 482, url: "", title: "", state: "open", draft: false, headSha: null, mergedAt: null } },
  // On GitHub already, 5 commits ahead of main: only the 2 its waiting push holds wait for an OK.
  { name: "otterflo/ENG-15-guest-checkout", default: false, sha: "c0ffee1", ahead: 5, waitingPush: true, waitingCommits: 2, task: { id: "ENG-15", title: "Guest checkout" }, pullRequest: null },
];

function render(element: ReactElement, seed?: (client: QueryClient) => void): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed?.(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

describe("repo folders in the tree", () => {
  it("finds the repo a folder is, or is inside, by path", () => {
    const folders = repoFolders(tree, [mount]);
    expect(folders.mountOf(tree.nodes.get("web"))?.repo).toBe("acme/web");
    expect(folders.mountOf(tree.nodes.get("tasks"))).toBeNull();
    expect(folders.containing("web")?.folder.id).toBe("web");
    expect(folders.containing("dev")).toBeNull();
    expect(repoFolders(tree, []).containing("web")).toBeNull();
  });

  it("knows the branch a repo's open code tab shows", () => {
    expect(viewedRef(codeTabId("m1", "otterflo/ENG-12-csv-export", "src/csv.ts"), mount)).toBe("otterflo/ENG-12-csv-export");
    expect(viewedRef(codeTabId("m2", "main", "a.ts"), mount)).toBeNull();
    expect(viewedRef("web", mount)).toBeNull();
  });
});

describe("the repo folder's tab (W113d, W114a)", () => {
  it("loading: the repo's header, and skeletons while its files come", () => {
    const html = render(createElement(RepoFolderView, { node: tree.nodes.get("web")!, mount }));
    expect(html).toContain("acme/web · git keeps this folder");
    expect(html).toMatch(/<h1[^>]*>web<\/h1>/);
    expect(html).toContain("Changes here go out as branches and pull requests.");
    expect(html).toContain("Open on GitHub");
    expect(html).not.toContain("Getting the files from GitHub");
  });

  it("just added: the files on their way, with what's done", () => {
    const fresh = { ...mount, createdAt: new Date(Date.now() - 60_000).toISOString() };
    const html = render(createElement(RepoFolderView, { node: tree.nodes.get("web")!, mount: fresh }));
    expect(html).toContain("Getting the files from GitHub");
    expect(html).toContain("Folder made");
    expect(html).toContain("Files on main");
    expect(html).toContain("Added to what agents read");
    expect(html).toContain("Alex Morgan added it to Files just now.");
  });

  const connected = (client: QueryClient) => {
    client.setQueryData(pullListKeys.list("ws_1", "m1", DEFAULT_PULL_FILTERS), pullList);
    client.setQueryData(githubKeys.tree("ws_1", "m1", "main", ""), files);
    client.setQueryData(githubKeys.branches("ws_1", "m1"), branches);
  };
  const at = (tab: string | undefined, seed: (client: QueryClient) => void = connected) => {
    address.search = tab ? { tab } : {};
    try {
      return render(createElement(RepoFolderView, { node: tree.nodes.get("web")!, mount }), seed);
    } finally {
      address.search = {};
    }
  };

  it("has tabs as GitHub's: Code, Pull requests with its count, Branches; Issues waits for its stream", () => {
    const html = at(undefined);
    expect(html).toMatch(/role="tablist"[^>]*aria-label="Repo"/);
    expect(html).toContain(">Code<");
    expect(html).toContain(">Pull requests<");
    expect(html).toContain("132");
    expect(html).toContain(">Branches<");
    expect(html).not.toContain(">Issues<");
    // Code is picked: the files on main, and nothing from the other tabs.
    expect(html).toMatch(/aria-selected="true"[^>]*>(?:(?!<\/button>).)*Code/);
    expect(html).toContain("Files on main");
    expect(html).toMatch(/Last change [^<]+ by Sam Taylor/);
    expect(html).toContain("Run tests on every pull request");
    expect(html).not.toContain("Add CSV export to orders");
    expect(html).not.toContain("Branches from tasks");
  });

  it("Pull requests (?tab=pulls): the list, its counts and quick views, a page at a time", () => {
    const html = at("pulls");
    expect(html).not.toContain("Files on main");
    expect(html).toContain("Add CSV export to orders");
    expect(html).toContain("Otterflo for Alex Morgan");
    expect(html).toContain("otterflo/ENG-12-csv-export");
    expect(html).toContain("1 check failed");
    expect(html).toContain("Review needed");
    expect(html).toContain("All open");
    expect(html).toContain("Needs your review");
    expect(html).toContain("1,204");
    expect(html).toContain("1–1 of 132");
    // In development a row opens the pull request's page in Otterflo.
    expect(html).toContain('href="/w/acme/repos/acme-web-m1/pulls/482"');
  });

  it("Branches (?tab=branches): the branches tasks and chats made", () => {
    const html = at("branches", (client) => {
      connected(client);
      client.setQueryData(githubKeys.branches("ws_1", "m1"), [
        ...branches,
        { name: "otterflo/chat-4f0e2a77-tidy-the-styles", default: false, task: null, chat: { id: "c1", title: "Tidy the styles" }, pullRequest: null },
      ]);
    });
    expect(html).not.toContain("Files on main");
    expect(html).toContain("Branches from tasks and chats");
    expect(html).toContain("Pushed · pull request #482");
    expect(html).toContain("2 commits wait for your OK to push");
    expect(html).not.toContain("5 commits wait for your OK to push");
    expect(html).toContain("Tidy the styles");
    expect(html).toContain("Not pushed yet");
  });

  it("Issues (?tab=issues) shows Code until the Issues tab ships", () => {
    const html = at("issues");
    expect(html).toContain("Files on main");
  });

  it("a server from before the list: the tab lists the open pull requests as the page did", () => {
    const html = at("pulls", (client) => {
      client.setQueryData(githubKeys.pulls("ws_1", "m1"), pulls);
      client.setQueryData(githubKeys.tree("ws_1", "m1", "main", ""), files);
      // The list's route answered 404: a query in error, as React Query keeps it.
      const key = pullListKeys.list("ws_1", "m1", DEFAULT_PULL_FILTERS);
      client.setQueryDefaults(key, { retryOnMount: false });
      const query = client.getQueryCache().build(client, { queryKey: key });
      query.setState({ status: "error", fetchStatus: "idle", error: new ApiError("api", 404, "not_found", "Not found") });
    });
    expect(html).toContain("Add CSV export to orders");
    expect(html).toContain("Claude Code for Alex");
    expect(html).toContain("Fix rounding in the cart total");
    expect(html).toContain("Checks passed");
    expect(html).not.toContain("Needs your review");
  });

  it("disconnected: says the repo can't be read", () => {
    const html = render(createElement(RepoFolderView, { node: tree.nodes.get("web")!, mount: { ...mount, status: "disconnected" } }));
    expect(html).toContain("GitHub isn&#x27;t connected right now");
  });
});

describe("the branch menu (W114b)", () => {
  it("lists the default branch and the one in view when the API has no list", () => {
    expect(branchRows(undefined, mount, "otterflo/ENG-12-csv-export").map((branch) => [branch.name, branch.default])).toEqual([
      ["main", true],
      ["otterflo/ENG-12-csv-export", false],
    ]);
  });

  it("says which task made each branch, its pull request, or that it waits for your OK", () => {
    expect(branchNote(branches[0]!)).toBeNull();
    expect(branchNote(branches[1]!)).toEqual({ text: "ENG-12 · pull request #482", waiting: false });
    expect(branchNote(branches[2]!)).toEqual({ text: "ENG-15 · waiting for your OK to push", waiting: true });
    expect(branchNote({ name: "sam/cart-rounding", default: false, task: null, by: { name: "Sam Taylor", agent: null }, pullRequest: { ...branches[1]!.pullRequest!, number: 479 } })).toEqual({
      text: "Sam Taylor · pull request #479",
      waiting: false,
    });
  });

  it("knows a mount made in the last ten minutes", () => {
    expect(isNewMount({ ...mount, createdAt: "2026-11-27T11:55:00Z" }, now)).toBe(true);
    expect(isNewMount(mount, now)).toBe(false);
  });
});

describe("a document dropped on a repo (W114c)", () => {
  const drop = {
    workspaceId: "ws_1",
    mount,
    folderName: "web",
    besideName: "Development",
    label: "Q4 roadmap.md",
    at: null,
    putBeside: async () => true,
  };

  it("asks, with beside the repo picked", () => {
    // Its title and description belong to a dialog: the form renders inside one.
    const html = render(createElement(Dialog, { open: true }, createElement(RepoDropForm, { drop, onDone: () => undefined })));
    expect(html).toContain("web is a code repo");
    expect(html).toContain("Git keeps everything inside it. Where should Q4 roadmap.md go?");
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>[\s\S]*?Put it beside the repo, in Development/);
    expect(html).toMatch(/role="radio" aria-checked="false"[^>]*>[\s\S]*?Add it to the repo/);
    for (const chip of ["Versions and Rewind", "Saved right away", "New branch", "Your OK to push", "Pull request"]) expect(html).toContain(chip);
    expect(html).toContain("Put in Development");
  });

  it("names what was dropped, and the task that adds it to the repo", () => {
    expect(dropLabel(["Q4 roadmap.md"])).toBe("Q4 roadmap.md");
    expect(dropLabel(["a.md", "b.md", "c.md"])).toBe("3 files");
    const task = intoRepoTask(drop);
    expect(task.title).toBe("Add Q4 roadmap.md to acme/web");
    expect(task.description).toContain("put in /Development");
    expect(task.description).toContain("on this task's branch");
  });
});

describe("code coloring", () => {
  it("colors keywords, strings, numbers and calls", () => {
    const kinds = tokenize('import { formatMoney } from "../money"; slice(0, 10)').filter((token) => token.kind !== "plain");
    expect(kinds).toEqual([
      { kind: "keyword", text: "import" },
      { kind: "keyword", text: "from" },
      { kind: "string", text: '"../money"' },
      { kind: "call", text: "slice" },
      { kind: "number", text: "0" },
      { kind: "number", text: "10" },
    ]);
  });
});
