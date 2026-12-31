import { cloneElement, createElement, Fragment, type ReactElement, type ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { APP, APP_SLUG, CHAT, drawAt, repo, type Known } from "@/features/code/__tests__/code-app";
import { compactId } from "@/lib/links";
import type { StorageNode } from "@/lib/storage/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import type { PullList, PullRow } from "../pull-list/types";
import type { RepoBranch, RepoFile, RepoMount, RepoPull, RepoTree } from "../types";

/* A repository as somebody sees it: on its page in Code, and on its folder in Files. */

const node = (id: string, parentId: string | null, name: string, path: string) =>
  ({ id, parentId, rootId: "root-dev", kind: "folder", name, path, updatedAt: "2026-12-20T10:00:00Z", updatedBy: null }) as unknown as StorageNode;
const tree = loadTree(emptyTree, { full: true, cursor: "1", removed: [], nodes: [node("root-dev", null, "Development", "/Development"), node("app", "root-dev", "acme-app", "/Development/acme-app")] });
vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<typeof import("@/lib/storage/workspace-storage")>()), useTreeState: () => tree }));

// Menus are drawn open, so a test can read them.
vi.mock("@otterflo/ui/components/dropdown-menu", async (original) => {
  const inside = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children);
  return {
    ...(await original<typeof import("@otterflo/ui/components/dropdown-menu")>()),
    DropdownMenu: inside,
    DropdownMenuTrigger: ({ render, children }: { render: ReactElement; children?: ReactNode }) => cloneElement(render, {}, children),
    DropdownMenuContent: ({ children }: { children?: ReactNode }) => createElement("div", { role: "menu" }, children),
    DropdownMenuItem: ({ render, children }: { render?: ReactElement; children?: ReactNode }) => cloneElement(render ?? createElement("div"), { role: "menuitem" } as object, children),
    DropdownMenuSeparator: () => null,
    DropdownMenuRadioGroup: inside,
    DropdownMenuRadioItem: ({ children }: { children?: ReactNode }) => createElement("div", { role: "menuitemradio" }, children),
  };
});

const { githubKeys } = await import("../api");
const { ApiError } = await import("@/lib/http/errors");
const { pendingApprovalsQuery } = await import("@/lib/api/queries");
const { DEFAULT_PULL_FILTERS, pullListKeys } = await import("../pull-list/api");
const { RepoPage } = await import("@/features/code/repo-page");
const { isNewMount } = await import("../repo-content");
const { branchNote, branchRows, branchTarget, waitingFor } = await import("../repo-branches");
const { readmeOf } = await import("../repo-code");
const { RepoFolderView } = await import("../repo-view");
const { RepoRowItems } = await import("../repo-menu");

const MOUNT: RepoMount = repo(APP, "acme-app", { defaultBranch: "main", createdBy: { userId: "u-alex", name: "Alex Morgan" }, createdAt: "2026-11-20T10:00:00Z", summary: "The app our customers use every day" });

const FILES: RepoTree = {
  ref: "main",
  path: "",
  lastCommit: { message: "Fix rounding in the cart total", author: "Sam Taylor", date: "2026-12-20T10:00:00Z" },
  entries: [
    { name: "src", path: "src", kind: "folder", lastCommit: { message: "Run tests on every pull request", date: "2026-10-30T10:00:00Z" } },
    { name: "package.json", path: "package.json", kind: "file", lastCommit: { message: "Update the payments library", date: "2026-11-20T10:00:00Z" } },
  ],
};

const row = (number: number, title: string, over: Partial<PullRow> = {}): PullRow => ({
  number,
  title,
  url: `https://github.com/acme/acme-app/pull/${number}`,
  state: "open",
  draft: false,
  branch: "otterflo/DEV-52-csv-export",
  baseBranch: "main",
  author: { login: "otterflo[bot]", name: null, avatarUrl: null, kind: "bot" },
  openedFor: { userId: "u-alex", name: "Alex Morgan" },
  checks: { state: "failed", total: 3, passed: 2, failed: 1, running: 0 },
  review: "review_required",
  comments: 3,
  createdAt: "2026-12-19T09:00:00Z",
  updatedAt: "2026-12-20T10:00:00Z",
  ...over,
});
const PULLS: PullList = {
  items: [row(482, "Add CSV export to orders")],
  total: 132,
  offset: 0,
  pageSize: 25,
  prevCursor: null,
  nextCursor: "next",
  counts: { open: 132, closed: 1204 },
  viewer: { login: "alexmorgan", needsReconnect: false },
};

const pull = (number: number, title: string, state: "open" | "merged" = "open") => ({ number, url: "", title, state, draft: false, headSha: null, mergedAt: null });
const BRANCHES: RepoBranch[] = [
  { name: "main", default: true, sha: "a1", task: null, pullRequest: null },
  { name: "otterflo/DEV-52-csv-export", default: false, sha: "b2", by: { name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" } }, task: { id: "DEV-52", title: "Add CSV export to orders" }, pullRequest: pull(482, "Add CSV export to orders") },
  // On GitHub already, 5 commits ahead of main: only the 2 its waiting push holds wait for an OK.
  { name: "otterflo/DEV-55-guest-checkout", default: false, sha: "c3", ahead: 5, waitingPush: true, waitingCommits: 2, by: { name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" } }, task: { id: "DEV-55", title: "Guest checkout" }, pullRequest: null },
  { name: "otterflo/chat-4f0e2a77-tidy-the-styles", default: false, sha: null, ahead: 1, by: { name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" } }, task: null, chat: { id: CHAT, title: "Tidy the styles" }, pullRequest: null },
  { name: "sam/cart-rounding", default: false, sha: "d4", ahead: 1, by: { name: "Sam Taylor", agent: null }, task: null, pullRequest: null },
];

const connected = (client: QueryClient) => {
  client.setQueryData(githubKeys.tree("ws", APP, "main", ""), FILES);
  client.setQueryData(pullListKeys.list("ws", APP, DEFAULT_PULL_FILTERS), PULLS);
  client.setQueryData(githubKeys.branches("ws", APP), BRANCHES);
};

/** The page in Code at an address after its name, or the folder in Files at one. */
async function show(place: "Code" | "Files", search = "", { mount = MOUNT, seed = connected, ...known }: Known & { mount?: RepoMount } = {}) {
  const path = place === "Code" ? `/repos/${APP_SLUG}` : "/files/acme-app-1";
  const page = place === "Code" ? RepoPage : () => createElement(RepoFolderView, { node: tree.nodes.get("app")!, mount });
  const dom = await drawAt(`${path}${search}`, page, { repos: [mount], seed, ...known });
  const list = (label: string) => dom.querySelectorAll("ul").find((each) => each.getAttribute("aria-label") === label);
  return {
    text: dom.textContent,
    title: dom.querySelector("h1")?.textContent,
    parts: dom.querySelectorAll("[role=radio]").filter((each) => /^(Code|Pull|Branches|Issues)/.test(each.textContent)).map((each) => [each.textContent, each.getAttribute("aria-checked") === "true"]),
    choices: (dom.querySelector("[aria-label=How to show it]")?.querySelectorAll("[role=radio]") ?? []).map((each) => [each.textContent, each.getAttribute("aria-checked") === "true"]),
    rows: (label: string) => (list(label)?.querySelectorAll("li") ?? []).map((each) => each.textContent),
    links: (label: string) => (list(label)?.querySelectorAll("li") ?? []).map((each) => each.querySelector("a")?.getAttribute("href") ?? null),
    /** The files drawn line by line, with their numbers. */
    numbered: dom.querySelectorAll("[role=group]").map((group) => group.getAttribute("aria-label")).filter((label) => / on /.test(label ?? "")),
    link: (name: string) => dom.querySelectorAll("a").find((a) => a.textContent.includes(name))?.getAttribute("href") ?? null,
    menu: dom.querySelectorAll("[role=menu]").map((menu) => menu.querySelectorAll("[role=menuitem]").map((item) => item.textContent)).find((items) => items.includes("GitHub in Plugins")) ?? [],
    buttons: dom.querySelectorAll("button").map((button) => button.getAttribute("aria-label") ?? button.textContent),
    tags: (label: string) => (list(label)?.querySelectorAll("li") ?? []).map((each) => each.querySelectorAll("[data-slot=tag]").map((tag) => [tag.getAttribute("data-tone"), tag.textContent])),
  };
}

describe("a repository's page", () => {
  for (const place of ["Code", "Files"] as const) {
    it(`says what the repository is, then its code at the main branch (${place})`, async () => {
      const page = await show(place);
      expect(page.title).toBe("acme-app");
      expect(page.text).toContain("The app our customers use every day");
      expect(page.text).toContain("Development");
      expect(page.link("acme/acme-app")).toBe("https://github.com/acme/acme-app");
      expect(page.parts).toEqual([["Code", true], ["Pull requests 132", false], ["Branches", false]]);
      expect(page.rows("Files")).toHaveLength(2);
      expect(page.rows("Files")[0]).toContain("Run tests on every pull request");
      expect(page.text).toMatch(/Changed .+ by Sam Taylor/);
      expect(page.text).not.toContain("Add CSV export to orders");
    });

    it(`has the part the address names; issues show the code until they are there (${place})`, async () => {
      expect((await show(place, "?tab=pulls")).rows("Pull requests")).toHaveLength(1);
      expect((await show(place, "?tab=branches")).rows("Other branches")).toHaveLength(2);
      const issues = await show(place, "?tab=issues");
      expect(issues.parts[0]).toEqual(["Code", true]);
      expect(issues.rows("Files")).toHaveLength(2);
    });
  }

  it("leads into folders and files by links in Code, by buttons in Files", async () => {
    const code = await show("Code");
    expect(code.links("Files")).toEqual([`/w/acme/repos/${APP_SLUG}?folder=src`, `/w/acme/repos/${APP_SLUG}?path=package.json`]);
    const files = await show("Files");
    expect(files.links("Files")).toEqual([null, null]);
    expect(files.buttons).toContain("package.json");
  });

  it("opens a file in the folder's place, with the way back up", async () => {
    const file: RepoFile = { ref: "main", path: "src/lib/api.ts", size: 40, text: "export const limit = 10;\nexport const page = 1;\n", addedLines: [2] };
    const page = await show("Code", "?path=src/lib/api.ts", { seed: (client) => (connected(client), client.setQueryData(githubKeys.file("ws", APP, "main", "src/lib/api.ts"), file)) });
    expect(page.text).toContain("export const limit = 10;");
    expect(page.numbered).toEqual(["src/lib/api.ts on main"]);
    expect(page.choices).toEqual([]);
    expect(page.rows("Files")).toEqual([]);
    expect(page.link("src")).toBe(`/w/acme/repos/${APP_SLUG}?folder=src`);
    // The branch menu, and what is only said of a folder.
    expect(page.buttons).toContain("Branch: main");
    expect(page.text).not.toContain("by Sam Taylor");
  });

  it("opens Markdown to read, with a choice to see it as it is written", async () => {
    const page = await show("Code", "?path=docs/notes.md", { seed: (client) => (connected(client), client.setQueryData(githubKeys.file("ws", APP, "main", "docs/notes.md"), { ref: "main", path: "docs/notes.md", size: 20, text: "# Release notes\n\nNothing yet.\n" })) });
    expect(page.text).toContain("Release notes");
    expect(page.choices).toEqual([["Text", true], ["Code", false]]);
    expect(page.numbered).toEqual([]);
  });

  it("says how a branch stands to the main one, and leads to its change", async () => {
    const page = await show("Code", "?branch=otterflo/DEV-55-guest-checkout");
    expect(page.text).toContain("5 commits ahead of main");
    expect(page.link("Guest checkout")).toBe(`/w/acme/repos/${APP_SLUG}/changes/DEV-55`);
    expect((await show("Code")).text).not.toContain("ahead of main");
  });

  it("without a file that is asked for says so, and offers no second try", async () => {
    const missing = (client: QueryClient) => {
      connected(client);
      const key = githubKeys.file("ws", APP, "main", "gone.ts");
      client.setQueryDefaults(key, { retryOnMount: false });
      client.getQueryCache().build(client, { queryKey: key }).setState({ status: "error", fetchStatus: "idle", error: new ApiError("api", 404, "not_found", "gone.ts isn't in acme/acme-app at main.") });
    };
    const page = await show("Code", "?path=gone.ts", { seed: missing });
    expect(page.text).toContain("gone.ts isn't in acme/acme-app at main.");
    expect(page.buttons).not.toContain("Try again");
  });

  it("shows what it is while its files are on their way", async () => {
    const page = await show("Code", "", { seed: () => undefined });
    expect(page.title).toBe("acme-app");
    expect(page.parts.map(([name]) => name)).toEqual(["Code", "Pull requests", "Branches"]);
    expect(page.rows("Files")).toEqual([]);
    expect(page.text).not.toContain("Getting the files from GitHub");
    expect(page.text).not.toContain("didn't load");
  });

  it("right after it was added, says that its files are on their way and what is done", async () => {
    const mount = { ...MOUNT, createdAt: new Date(Date.now() - 20_000).toISOString() };
    const page = await show("Code", "", { mount, seed: () => undefined });
    expect(page.text).toContain("Alex Morgan added it to Files just now");
    for (const step of ["Getting the files from GitHub", "Folder made", "Access set from Development", "Files on main", "Added to what agents read"]) expect(page.text).toContain(step);
    expect(isNewMount({ ...MOUNT, createdAt: "2026-11-27T11:55:00Z" }, new Date("2026-11-27T12:00:00Z"))).toBe(true);
    expect(isNewMount(MOUNT, new Date("2026-11-27T12:00:00Z"))).toBe(false);
  });

  it("that can't be read says only why", async () => {
    const page = await show("Code", "?tab=pulls", { mount: { ...MOUNT, status: "disconnected", statusReason: "suspended" } });
    expect(page.text).toContain("The GitHub app is suspended on GitHub, so this repo can't be read.");
    expect(page.parts).toEqual([]);
    expect(page.buttons).not.toContain("New change");
  });

  it("from a server without the list has the open pull requests it knows", async () => {
    const older: RepoPull = {
      number: 479,
      url: "https://github.com/acme/acme-app/pull/479",
      title: "Fix rounding in the cart total",
      branch: "sam/cart-rounding",
      by: { name: "Sam Taylor", agent: null },
      task: null,
      checks: [{ name: "tests", status: "completed", conclusion: "success", url: null }],
    };
    const page = await show("Code", "?tab=pulls", {
      seed: (client) => {
        client.setQueryData(githubKeys.tree("ws", APP, "main", ""), FILES);
        client.setQueryData(githubKeys.pulls("ws", APP), [older]);
        const key = pullListKeys.list("ws", APP, DEFAULT_PULL_FILTERS);
        client.setQueryDefaults(key, { retryOnMount: false });
        client.getQueryCache().build(client, { queryKey: key }).setState({ status: "error", fetchStatus: "idle", error: new ApiError("api", 404, "not_found", "Not found") });
      },
    });
    expect(page.parts[1]).toEqual(["Pull requests 1", true]);
    expect(page.rows("Pull requests")[0]).toContain("Fix rounding in the cart total");
    expect(page.rows("Pull requests")[0]).toContain("Sam Taylor");
    expect(page.rows("Pull requests")[0]).toContain("Checks pass");
    expect(page.text).not.toContain("Needs your review");
  });
});

describe("a repository's menu", () => {
  it("leads to GitHub, to its other place and to Plugins, and takes it out for whoever may", async () => {
    expect((await show("Code")).menu).toEqual(["Open on GitHub", "Copy link", "Open in Files", "GitHub in Plugins", "Take out of Files…"]);
    expect((await show("Files")).menu).toEqual(["Open on GitHub", "Copy link", "Open in Code", "GitHub in Plugins", "Take out of Files…"]);
    expect((await show("Code", "", { role: "member" })).menu).toEqual(["Open on GitHub", "Copy link", "Open in Files", "GitHub in Plugins"]);
  });

  it("has only what works on its row in the tree: nothing is made, renamed or deleted there", async () => {
    const none = () => undefined;
    const items = async (role: "owner" | "member", mount = MOUNT) => {
      const dom = await drawAt("/files/acme-app-1", () => createElement(RepoRowItems, { mount, onOpen: none, onCopyLink: none, onTakeOut: none }), { role });
      return dom.querySelectorAll("[role=menuitem]").map((item) => item.textContent.replace(/[↵⌫]$/, ""));
    };
    expect(await items("owner")).toEqual(["Open", "Open in Code", "Copy link", "Take out of Files…"]);
    // One that GitHub isn't connected for is taken out just the same.
    expect(await items("owner", { ...MOUNT, status: "disconnected", statusReason: "not_connected" })).toContain("Take out of Files…");
    expect(await items("member")).toEqual(["Open", "Open in Code", "Copy link"]);
  });

  it("opens GitHub at what is on the screen", async () => {
    const github = async (search: string) => (await show("Code", search)).link("Open on GitHub");
    expect(await github("")).toBe("https://github.com/acme/acme-app");
    expect(await github("?tab=pulls")).toBe("https://github.com/acme/acme-app/pulls");
    expect(await github("?tab=branches")).toBe("https://github.com/acme/acme-app/branches");
    expect(await github("?folder=src/lib")).toBe("https://github.com/acme/acme-app/tree/main/src/lib");
    expect(await github("?branch=sam/cart-rounding")).toBe("https://github.com/acme/acme-app/tree/sam/cart-rounding");
    expect(await github("?branch=sam/cart-rounding&path=src/a b.ts")).toBe("https://github.com/acme/acme-app/blob/sam/cart-rounding/src/a%20b.ts");
  });
});

describe("a repository's branches", () => {
  it("has what tasks and chats work on first, each with its state and the way to its change", async () => {
    const page = await show("Code", "?tab=branches");
    const made = page.rows("From tasks and chats");
    expect(made).toHaveLength(3);
    expect(made[0]).toContain("Add CSV export to orders");
    expect(made[0]).toContain("#482");
    expect(made[1]).toContain("Guest checkout");
    expect(made[1]).toContain("2 commits");
    expect(made[1]).not.toContain("5 commits");
    expect(made[2]).toContain("Tidy the styles");
    expect(page.tags("From tasks and chats")).toEqual([[["gray", "Open"]], [["gray", "Waits for an OK"]], [["gray", "Not on GitHub yet"]]]);
    expect(page.links("From tasks and chats")).toEqual([`/w/acme/repos/${APP_SLUG}/pulls/482`, `/w/acme/repos/${APP_SLUG}/changes/DEV-55`, `/w/acme/repos/${APP_SLUG}/changes/${compactId(CHAT)}?chat=${CHAT}`]);
    // Other people's branches lead to their files.
    expect(page.rows("Other branches")[1]).toContain("Sam Taylor");
    expect(page.links("Other branches")).toEqual([`/w/acme/repos/${APP_SLUG}`, `/w/acme/repos/${APP_SLUG}?branch=sam%2Fcart-rounding`]);
  });

  it("counts an agent's branch among them for somebody who can't open the chat it came from", async () => {
    const branch: RepoBranch = { name: "fix/invite-bounce", default: false, task: null, chat: null, pullRequest: null, by: { name: "Blake Parker", agent: { id: "otterflo", name: "Otterflo" } } };
    const page = await show("Code", "?tab=branches", {
      seed: (client) => {
        connected(client);
        client.setQueryData(githubKeys.branches("ws", APP), [{ name: "main", default: true, task: null, pullRequest: null }, branch]);
      },
    });
    expect(page.rows("From tasks and chats")).toHaveLength(1);
    expect(page.rows("Other branches")).toHaveLength(1);
  });

  it("is amber only for the person a push waits for", async () => {
    const asks = (userId: string, name: string) => (client: QueryClient) => {
      connected(client);
      client.setQueryData(pendingApprovalsQuery("ws").queryKey, [
        { id: "a1", runId: "r1", tool: "git_push", status: "pending", input: { repo: "acme/acme-app", branch: "otterflo/DEV-55-guest-checkout", commitCount: 2 }, requestedFor: { userId, name } },
      ] as never);
    };
    expect((await show("Code", "?tab=branches", { seed: asks("u-alex", "Alex Morgan") })).tags("From tasks and chats")[1]).toEqual([["amber", "Waiting for you"]]);
    expect((await show("Code", "?tab=branches", { seed: asks("u-sam", "Sam Taylor") })).tags("From tasks and chats")[1]).toEqual([["gray", "Waiting for Sam"]]);
  });

  it("only knows the pushes that wait for this repository", () => {
    const push = (repoName: string, status = "pending", tool = "git_push") => ({ tool, status, input: { repo: repoName, branch: "b" }, requestedFor: { userId: "u1", name: "Alex Morgan" } }) as never;
    expect(waitingFor([push("ACME/acme-app")], "acme/acme-app").get("b")).toEqual({ userId: "u1", name: "Alex Morgan" });
    expect(waitingFor([push("acme/other"), push("acme/acme-app", "approved"), push("acme/acme-app", "pending", "ask_to_merge")], "acme/acme-app").size).toBe(0);
    expect(waitingFor(undefined, "acme/acme-app").size).toBe(0);
  });

  it("leads to the pull request while it is open, else to where the work goes on, else nowhere", () => {
    const at = (branch: Partial<RepoBranch>) => branchTarget({ name: "b", default: false, task: null, pullRequest: null, ...branch }, MOUNT)?.params;
    expect(at({ pullRequest: pull(482, "A"), task: { id: "DEV-52", title: "" } })).toMatchObject({ number: "482" });
    expect(at({ pullRequest: pull(482, "A", "merged"), chat: { id: CHAT, title: "A" } })).not.toHaveProperty("number");
    expect(at({ pullRequest: pull(482, "A", "merged") })).toMatchObject({ number: "482" });
    expect(at({})).toBeUndefined();
  });

  it("the menu lists the main branch and the one in view when the API has no list", () => {
    expect(branchRows(undefined, MOUNT, "otterflo/DEV-52-csv-export").map((branch) => [branch.name, branch.default])).toEqual([
      ["main", true],
      ["otterflo/DEV-52-csv-export", false],
    ]);
    expect(branchRows(BRANCHES, MOUNT, "main")).toHaveLength(BRANCHES.length);
  });

  it("the menu says which task made a branch, its pull request, or that it waits for an OK", () => {
    expect(BRANCHES.map(branchNote)).toEqual([null, "DEV-52 · pull request #482", "DEV-55 · waits for an OK to push", "Otterflo for Alex", "Sam Taylor"]);
  });
});

describe("a folder's README", () => {
  it("is the first of the names GitHub shows, whatever their case", () => {
    const file = (name: string) => ({ name, path: name, kind: "file" as const });
    expect(readmeOf([file("readme.txt"), file("README"), file("ReadMe.md")])?.name).toBe("ReadMe.md");
    expect(readmeOf([file("index.ts"), { name: "README.md", path: "README.md", kind: "folder" }])).toBeNull();
  });
});
