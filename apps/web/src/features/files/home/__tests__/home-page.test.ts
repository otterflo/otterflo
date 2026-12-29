import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { Team } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import { emptyTree, loadTree, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { fileTextQuery } from "../../content";
import type { HomeChange } from "../api";
import type { Leads } from "../changed";
import type { FilesHomeViewProps } from "../home-page";
import type { HomeRunWithLines, HomeWithRepos, RepoChange } from "../home-query";

const LinkStub = ({ to, className, children }: { to?: string; className?: string; children?: ReactNode }) => createElement("a", { href: to, className }, children);
vi.mock("@tanstack/react-router", async (original) => ({ ...(await original<typeof import("@tanstack/react-router")>()), Link: LinkStub }));

const { FilesHomeView } = await import("../home-page");
const { placesOf } = await import("../place");

const NOW = new Date(2026, 11, 7, 9, 0);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
/** Friday evening. */
const SINCE = new Date(2026, 11, 4, 18, 35).toISOString();
const BLAKE = { userId: "u-blake", name: "Blake Parker" };
const RILEY = { userId: "u-riley", name: "Riley Moore" };
const OTTERFLO = { id: "otterflo", name: "Otterflo" };

const GENERAL: Team = { id: "t-general", name: "General", key: "GEN", color: "saffron", icon: "home", rootId: "r-general", isGeneral: true, memberCount: 3, isMember: true };
const TEAMS = new Map([[GENERAL.rootId, GENERAL]]);

const node = (id: string, name: string, minutes: number, who = RILEY): TreeNode => ({
  id,
  parentId: "r-general",
  rootId: "r-general",
  kind: "file",
  name,
  path: "",
  version: 3,
  size: 900,
  mediaType: "text/markdown",
  updatedAt: ago(minutes),
  updatedBy: { ...who, agent: null, runId: null },
});
const root: TreeNode = { id: "r-general", parentId: null, rootId: "r-general", kind: "folder", name: "General", path: "", updatedAt: ago(9000), updatedBy: { ...BLAKE, agent: null, runId: null } };
const treeOf = (...nodes: TreeNode[]) => loadTree(emptyTree, { full: true, cursor: "9", removed: [], nodes: [root, ...nodes] });
const TREE = treeOf(node("n-roadmap", "roadmap.md", 10), node("n-bugs", "bugs.csv", 60));

let seq = 0;
const change = (nodeId: string, name: string, minutes: number, patch: Partial<HomeChange> = {}): HomeChange => ({
  seq: (seq += 1),
  nodeId,
  rootId: "r-general",
  fromRootId: null,
  parentId: "r-general",
  kind: "update",
  nodeKind: "file",
  name,
  path: `/General/${name}`,
  version: 3,
  size: 900,
  mediaType: "text/markdown",
  by: { ...RILEY, agent: null, runId: null, device: null },
  at: ago(minutes),
  ...patch,
});
const run = (id: string, patch: Partial<HomeRunWithLines> = {}): HomeRunWithLines => ({ id, status: "finished", state: "open", agent: OTTERFLO, person: RILEY, chatId: null, taskId: null, finishedAt: ago(5), lines: [], ...patch });
const repo = (id: string, patch: Partial<RepoChange> = {}): RepoChange => ({
  id,
  repo: "acme/acme-app",
  name: "acme-app",
  path: "/General/acme-app",
  nodeId: "f-app",
  mountId: "m-1",
  teamId: GENERAL.id,
  branch: null,
  title: "Changes in acme-app",
  agent: OTTERFLO,
  person: RILEY,
  chatId: null,
  added: 64,
  removed: 21,
  files: 3,
  commits: 1,
  pullRequest: null,
  at: ago(3),
  ...patch,
});
const ACTIVE: ActiveWorkspace = {
  me: { user: { id: BLAKE.userId, name: BLAKE.name, email: "blake@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-acme" },
  workspace: { id: "ws-acme", name: "Acme", slug: "acme", role: "member" },
};
const homeOf = (patch: Partial<HomeWithRepos> = {}): HomeWithRepos => ({ since: SINCE, suggestions: [], changes: [], runs: [], comments: [], repoChanges: [], more: false, ...patch });

/** Where a row leads, as its address. */
const hrefOf = (leads: Leads) => ("url" in leads ? leads.url : `#${leads.item.kind}:${JSON.stringify(leads.item)}`);

/** `texts`: what is in files that were read already, by their id. */
function render(patch: Partial<FilesHomeViewProps> = {}, texts: Record<string, string> = {}): string {
  const state: TreeState = patch.state ?? TREE;
  const props: FilesHomeViewProps = {
    greeting: "Good morning, Blake",
    box: createElement("div", { "data-box": "" }),
    workspace: { id: "ws-acme", name: "Acme" },
    me: BLAKE.userId,
    state,
    storage: null,
    places: placesOf(state, TEAMS),
    pictures: new Map(),
    home: homeOf({ changes: [change("n-roadmap", "roadmap.md", 10)] }),
    chats: {},
    now: NOW,
    link: (leads) => ({ href: hrefOf(leads), onClick: () => undefined }),
    loading: false,
    failed: null,
    onRetry: () => undefined,
    ...patch,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const [nodeId, text] of Object.entries(texts)) client.setQueryData(fileTextQuery({} as StorageClient, "ws-acme", nodeId, 3).queryKey, { text, mediaType: "text/markdown", version: 3, contentHash: null });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: ACTIVE }, createElement(FilesHomeView, props))));
}

/** What the page says, in its order. */
const textOf = (html: string) => html.replace(/<[^>]*>/g, "\u0001").split(/\u0001+/).map((part) => part.trim()).filter(Boolean);
const count = (html: string, part: string) => html.split(part).length - 1;
const rowsOf = (html: string) => html.split('aria-labelledby="home-changed"').at(-1)!.split("<li").slice(1);

describe("Home", () => {
  it("greets, then has the box, the files to jump back into and what changed, in that order", () => {
    const html = render();
    const order = ["Good morning, Blake", "data-box", "Jump back in", "Changed since Friday", "History"].map((part) => html.indexOf(part));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order).not.toContain(-1);
    expect(textOf(html)).toEqual(expect.arrayContaining(["roadmap.md", "Riley Moore", "Changed", "General"]));
  });

  it("has Working now between the box and Jump back in, and nothing else differs", () => {
    const working = createElement("div", { id: "working" });
    const html = render({ working });
    expect(html.indexOf("data-box")).toBeLessThan(html.indexOf('id="working"'));
    expect(html.indexOf('id="working"')).toBeLessThan(html.indexOf("Jump back in"));
    expect(html.replace('<div id="working"></div>', "")).toBe(render());
  });

  it("waits with what stands under Working now until it knows whether that is there", () => {
    expect(render({ held: true })).not.toMatch(/Jump back in|Changed since/);
  });

  it("says in one line that nothing changed, with the way to History", () => {
    const html = render({ home: homeOf() });
    expect(html).toContain("Nothing changed since Friday.");
    expect(html).not.toContain("Changed since");
    expect(html).toContain("History");
    expect(html).toContain("Jump back in");
    expect(render({ home: homeOf({ since: null }) })).toContain("Nothing changed in the last 7 days.");
  });

  it("has no Jump back in without files, and still says what changed in a repository", () => {
    const html = render({ state: treeOf(), home: homeOf({ repoChanges: [repo("b-1")] }) });
    expect(html).not.toContain("Jump back in");
    expect(html).toContain("Changes in acme-app");
  });

  it("has the first things to ask for under the box, and what is left to set up at its foot", () => {
    const parts = { firstThings: createElement("div", { id: "things" }), setup: createElement("div", { id: "setup" }) };
    const html = render(parts);
    const order = ["data-box", 'id="things"', "Jump back in", "Changed since Friday", 'id="setup"'].map((part) => html.indexOf(part));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order).not.toContain(-1);
    const isNew = render({ ...parts, isNew: true });
    expect(isNew).toContain('id="things"');
    expect(isNew).toContain('id="setup"');
    expect(isNew).not.toMatch(/Jump back in|Changed since|Nothing changed|History/);
  });

  it("keeps the greeting's place while it doesn't know which one it is", () => {
    const html = render({ greeting: null });
    expect(html).not.toContain("<h1");
    expect(html).toContain('<div class="h-9"></div><div class="mt-[18px]"><div data-box=""></div></div>');
  });

  it("keeps the places of its cards and rows while it loads, and says nothing that isn't known", () => {
    const html = render({ loading: true, home: null, state: emptyTree });
    expect(count(html, 'aria-busy="true"')).toBe(2);
    expect(count(html, "h-[108px]")).toBe(4);
    expect(count(html, "h-[54px]")).toBe(6);
    expect(html).not.toMatch(/Changed since|Nothing changed|Can&#x27;t/);
  });

  it("says in its own section that what changed can't be read, while the files are there", () => {
    const html = render({ failed: "changes", home: null });
    expect(html).toContain("Can&#x27;t load what changed.");
    expect(count(html, "Try again")).toBe(1);
    expect(html).toContain("roadmap.md");
    expect(html).not.toContain("Nothing changed");
  });

  it("says that the files can't be loaded, and still has the box", () => {
    const html = render({ failed: "files", home: null, state: emptyTree });
    expect(html).toContain("Can&#x27;t load your files.");
    expect(html).toContain("data-box");
  });
});

describe("the rows of what changed", () => {
  it("shows six, and offers the others", () => {
    const names = Array.from({ length: 9 }, (_, index) => `page-${index}.md`);
    const state = treeOf(...names.map((name, index) => node(`n-${index}`, name, index)));
    const changes = names.map((name, index) => change(`n-${index}`, name, index * 40));
    const html = render({ state, home: homeOf({ changes }) });
    expect(rowsOf(html)).toHaveLength(6);
    expect(html).toContain("Show more");
    expect(render({ state, home: homeOf({ changes: changes.slice(0, 6) }) })).not.toContain("Show more");
  });

  it("points to History when there is more than it was told", () => {
    const html = render({ home: homeOf({ changes: [change("n-roadmap", "roadmap.md", 10)], more: true }) });
    expect(html).toContain("Older changes are in");
  });

  it("names who did it, and whom an agent did it for", () => {
    const html = render({
      home: homeOf({
        changes: [
          change("n-roadmap", "roadmap.md", 10, { by: { ...RILEY, agent: OTTERFLO, runId: "run-1", device: null } }),
          change("n-bugs", "bugs.csv", 60, { by: { ...BLAKE, agent: null, runId: null, device: null }, mediaType: "text/csv" }),
        ],
        runs: [run("run-1")],
        repoChanges: [repo("b-1", { person: BLAKE, chatId: "chat-1", title: "The customer list opens faster" })],
      }),
    });
    const [first, second, third] = rowsOf(html).map(textOf);
    expect(first).toEqual(expect.arrayContaining(["The customer list opens faster", "acme-app", "Otterflo, for you", "+64", "General", "8:57 AM"]));
    expect(second).toEqual(expect.arrayContaining(["roadmap.md", "Doc", "Otterflo, for Riley", "Changed"]));
    expect(third).toEqual(expect.arrayContaining(["bugs.csv", "Sheet", "You", "Changed"]));
  });

  it("calls a page what it calls itself once it is read, over its name", () => {
    const linesOf = (...text: string[]) => {
      const row = textOf(rowsOf(render({ storage: {} as StorageClient }, text.length > 0 ? { "n-roadmap": text[0]! } : {}))[0]!);
      return row.slice(row.indexOf("RM") + 1, row.indexOf(","));
    };
    // The second line doesn't say "Doc" for a moment first.
    expect(linesOf()).toEqual(["roadmap.md", "roadmap.md"]);
    expect(linesOf("# What we ship in January")).toEqual(["What we ship in January", "roadmap.md"]);
    expect(linesOf("No heading.")).toEqual(["roadmap.md", "Doc"]);
    expect(linesOf("# Roadmap")).toEqual(["Roadmap", "Doc"]);
  });

  it("has a folder by its name, and shows it in the tree", () => {
    const folder: TreeNode = { ...root, id: "f-launch", parentId: root.id, name: "Spring launch" };
    const renamed = change("f-launch", "Spring launch", 10, { kind: "rename", nodeKind: "folder", version: null, size: null, mediaType: null });
    const [row, ...others] = rowsOf(render({ state: treeOf(folder), home: homeOf({ changes: [renamed] }) }));
    expect(others).toEqual([]);
    expect(textOf(row!)).toEqual(expect.arrayContaining(["Spring launch", "Folder", "Riley Moore", "Renamed", "General", "8:50 AM"]));
    expect(row).toContain("#node:{&quot;kind&quot;:&quot;node&quot;,&quot;node&quot;:{&quot;id&quot;:&quot;f-launch&quot;,&quot;name&quot;:&quot;Spring launch&quot;,&quot;kind&quot;:&quot;folder&quot;}}");
  });

  it("gives away nothing of someone else's chat: no title, no branch, no way in", () => {
    const html = render({ home: homeOf({ changes: [change("n-roadmap", "roadmap.md", 10, { by: { ...RILEY, agent: OTTERFLO, runId: "run-1", device: null } })], runs: [run("run-1")], repoChanges: [repo("b-1")] }) });
    const [first, second] = rowsOf(html);
    expect(textOf(first!)).toEqual(expect.arrayContaining(["Changes in acme-app", "Otterflo, for Riley"]));
    expect(first).toContain("#node:");
    expect(second).toContain("#node:");
    expect(html).not.toContain("#chat:");
  });

  it("is a link to what changed, and none when that is deleted", () => {
    const html = render({
      home: homeOf({
        changes: [change("n-roadmap", "roadmap.md", 10), change("n-gone", "old-plan.md", 30, { kind: "delete" })],
        repoChanges: [repo("b-1", { chatId: "chat-1", person: BLAKE })],
      }),
    });
    const [own, file, gone] = rowsOf(html);
    expect(own).toContain("#chat:");
    expect(file).toContain("n-roadmap");
    expect(textOf(gone!)).toEqual(expect.arrayContaining(["old-plan.md", "Deleted"]));
    expect(gone).not.toContain("<a");
  });

  it("names the first of many files, each a link of its own", () => {
    const names = ["plan.md", "brief.md", "copy.md", "faq.md", "kit.md"];
    const state = treeOf(...names.map((name, index) => node(`n-${index}`, name, index)));
    const html = render({ state, home: homeOf({ changes: names.map((name, index) => change(`n-${index}`, name, index, { by: { ...RILEY, agent: OTTERFLO, runId: "run-1", device: null } })), runs: [run("run-1")] }) });
    expect(rowsOf(html)).toHaveLength(1);
    expect(textOf(rowsOf(html)[0]!).join(" ").replace(/ ,/g, ",")).toContain("5 files");
    expect(count(rowsOf(html)[0]!, "#node:")).toBeGreaterThanOrEqual(3);
    expect(html).toContain("and 2 more");
  });

  it("shows that an agent still works on it, and what waits for the reader in amber", () => {
    const row = (state: HomeRunWithLines["state"], person = BLAKE) =>
      rowsOf(render({ home: homeOf({ changes: [change("n-roadmap", "roadmap.md", 10, { by: { ...person, agent: OTTERFLO, runId: "run-1", device: null } })], runs: [run("run-1", { state, person })] }) }))[0]!;
    expect(row("working")).toContain('aria-label="Otterflo is working on this"');
    expect(row("open")).not.toContain("is working on this");
    expect(row("waiting")).toMatch(/data-tone="amber"[^]*Waiting for you/);
    expect(row("waiting", RILEY)).not.toContain("Waiting");
  });
});
