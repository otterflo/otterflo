import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, appAt } from "@/features/chats/beside/__tests__/app-at";
import { answer, change, REPOS, run } from "@/features/code/__tests__/code-app";
import { codeKeys } from "@/features/code/api";
import type { CodeChanges } from "@/features/code/list";
import { githubKeys } from "@/features/github/api";
import type { RepoMount } from "@/features/github/types";
import { uiSettingsKeys } from "@/features/side-panel/ui-settings";
import { tasksQuery } from "@/features/tasks/queries";
import type { TaskSummary } from "@/features/tasks/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { smallDom, type SmallElement } from "@/test/small-dom";

/* The page Apps as somebody reads it: what each app says of itself, where it leads, and what can be switched. */

interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  "aria-labelledby": string;
}
const app = vi.hoisted(() => ({ tree: null as unknown, sync: "synced", runs: [] as unknown[], switches: [] as unknown[] }));
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => app.tree,
  useTreeSyncStatus: () => ({ status: app.sync, pending: 0 }),
  useWorkspaceStorage: () => null,
}));
vi.mock("@/features/runs/use-running", async (original) => ({ ...(await original<typeof import("@/features/runs/use-running")>()), useRunning: () => ({ rows: app.runs, entries: [], loaded: true }) }));
vi.mock("@/shell/runtime/workspace-runtime", async (original) => ({ ...(await original<typeof import("@/shell/runtime/workspace-runtime")>()), useAgentActivity: () => ({ nodes: new Map() }) }));
vi.mock("@/shell/side-panel-header", () => ({ SidePanelHeader: ({ children }: { children: string }) => createElement("h2", null, children) }));
vi.mock("@otterflo/ui/components/switch", () => ({
  Switch: (props: SwitchProps) => {
    app.switches.push(props);
    return createElement("span", { role: "switch", tabIndex: 0, "aria-checked": props.checked, "aria-labelledby": props["aria-labelledby"] });
  },
}));

const { AppsPage } = await import("../apps-page");
const { AppsSidePanel } = await import("../side-panel");
const { activeActivityId } = await import("@/shell/activity");
const { useMenuApps } = await import("@/shell/menu");
const { commandSources, menu } = await import("@/shell/registry");

const task = (n: number, over: Partial<TaskSummary> = {}) =>
  ({ id: `A-${n}`, nodeId: `n-${n}`, title: `Task ${n}`, status: "todo", due: null, rank: "a0", assignee: null, reviewer: null, running: null, lastRun: null, startedBy: null, teamId: null, projectId: null, labels: [], priority: "none", path: `/Tasks/${n}.md`, ...over }) as unknown as TaskSummary;
const LATE = "2020-01-01";

const design = (name: string) => [
  node({ id: `d-${name}`, name, kind: "folder", parentId: "m", rootId: "m" }),
  node({ id: `d-${name}-json`, name: "design.json", parentId: `d-${name}`, rootId: "m" }),
];
const treeOf = (...names: string[]) => loadTree(emptyTree, fullTree([node({ id: "m", name: "Marketing", kind: "folder" }), ...names.flatMap(design)]));

/** What the API answers about the menu, and what it answered before it kept that. */
const older = { sidePanel: { order: [], collapsed: [] }, layout: { chatSide: "center", filePanelWidth: null }, updatedAt: null };

interface Known {
  tasks?: TaskSummary[] | Error;
  repos?: RepoMount[] | Error;
  status?: object;
  changes?: CodeChanges | Error;
  hidden?: string[];
  /** What the settings answer, when it isn't today's. */
  settings?: object;
}

async function appsWith({ tasks = [], repos = REPOS, status, changes = answer([]), hidden = [], settings = { ...older, menu: { hidden } } }: Known = {}, url = "/w/acme/apps") {
  app.switches = [];
  const at = await appAt(url);
  const put = async (queryKey: readonly unknown[], data: unknown) => {
    if (!(data instanceof Error)) return void at.queryClient.setQueryData(queryKey, data);
    await at.queryClient.fetchQuery({ queryKey, queryFn: () => Promise.reject(data), retry: false }).catch(() => undefined);
    at.queryClient.setQueryDefaults(queryKey, { retryOnMount: false });
  };
  await put(uiSettingsKeys.settings(ACME), settings);
  await put(tasksQuery(ACME, {}).queryKey, tasks);
  await put(githubKeys.mounts(ACME), repos);
  if (status) await put(githubKeys.status(ACME), status);
  await put(codeKeys.list(ACME, "open", null), changes instanceof Error ? changes : { pages: [changes], pageParams: [null] });
  return at;
}

/** A name that other elements give: `aria-labelledby`. */
const named = (dom: SmallElement, element: SmallElement) =>
  element.getAttribute("aria-label") ??
  (element.getAttribute("aria-labelledby") ?? "")
    .split(" ")
    .map((id) => dom.inside.find((each) => each.getAttribute("id") === id)?.textContent)
    .join(" ");

async function pageWith(known: Known = {}) {
  const dom = smallDom((await appsWith(known)).drawn(createElement(AppsPage)));
  const cards = dom.querySelectorAll("section").map((card) => {
    const links = card.querySelectorAll("a");
    const picture = card.querySelector("[inert]");
    return {
      name: named(dom, card),
      line: card.querySelector("p")!.textContent,
      /** Where Open leads, and the picture, by the name each has. */
      links: links.map((link) => `${named(dom, link)} ${link.getAttribute("href")!.replace("/w/acme", "")}`),
      picture: picture?.textContent ?? null,
      /** The last thing in the card, when it isn't a picture. */
      instead: picture ? null : (card.children.at(-1) as SmallElement).textContent,
      switches: card.querySelectorAll("[role=switch]").map((each) => `${named(dom, each)} ${each.getAttribute("aria-checked")}`),
      /** What takes the keyboard, outside the pictures. */
      stops: card.querySelectorAll("a,button,[tabindex]").filter((each) => !each.closest("[inert]")).map((each) => named(dom, each) || each.textContent),
      card,
    };
  });
  return { dom, cards, title: dom.querySelector("h1")?.textContent };
}

beforeEach(() => {
  app.tree = treeOf();
  app.sync = "synced";
  app.runs = [];
});

describe("the page Apps", () => {
  it("has a card for each app there is, with what is in it, and leads to the page that shows the same", async () => {
    app.tree = treeOf("Banner", "Invite screen");
    const { title, cards } = await pageWith({
      tasks: [task(1, { due: LATE }), task(2, { due: LATE, status: "in_review" }), task(3)],
      changes: answer([change(214, "The customer list opens faster", { ready: true }), change(218, "Fewer steps to invite")]),
    });
    expect(title).toBe("Your apps");
    expect(cards.map(({ name, line, links }) => [name, line, ...links])).toEqual([
      ["Tasks", "2 due this week", "Open Tasks /tasks/due", "Open Tasks /tasks/due"],
      ["Designs", "2 designs", "Open Designs /design", "Open Designs /design"],
      ["Code", "2 open changes", "Open Code /code/open", "Open Code /code/open"],
    ]);
    // Of the tasks only those the line counts are there.
    expect(cards[0]!.picture).toBe("To do1Task 1In progressIn review1Task 2");
    expect(cards[2]!.picture).toContain("The customer list opens faster");
    expect(cards[2]!.picture).toContain("Ready");
  });

  it("has nothing to stop at in a card but the switch, Open and the picture as a whole", async () => {
    app.tree = treeOf("Banner");
    const { cards } = await pageWith({ tasks: [task(1, { due: LATE })], changes: answer([change(214, "The customer list opens faster")]) });
    for (const { name, stops, card } of cards) {
      expect(stops).toEqual([`${name} In your menu`, `Open ${name}`, `Open ${name}`]);
      // What is seen in it is out of the reading order too, so nothing is said twice.
      const inside = card.querySelectorAll("a").at(-1)!.children as SmallElement[];
      expect(inside.map((each) => [each.getAttribute("inert"), each.getAttribute("aria-hidden")])).toEqual([["", "true"]]);
      expect(inside[0]!.querySelectorAll("a,button,[tabindex],[role=button]")).toEqual([]);
    }
  });

  it("says of a change what the list of them says", async () => {
    const mine = change(1, "Invites always arrive", { chatId: run().target.chatId, ready: true, changes: { files: 1, added: 9, removed: 0 } });
    app.runs = [run()];
    const working = (await pageWith({ changes: answer([mine]) })).cards[2]!;
    expect(working.picture).toMatch(/^Invites always arrive.*\+9.*Otterflo, for youacme-app/);
    // An agent is at work on it, so nobody calls it ready.
    expect(working.picture).not.toContain("Ready");
    app.runs = [run({ status: "waiting_approval", waiting: { kind: "approval", label: "Push" } } as never)];
    expect((await pageWith({ changes: answer([mine]) })).cards[2]!.picture).toContain("Waiting for you");
  });

  it("shows three changes at most and four tasks of a column, and the whole numbers", async () => {
    const { cards } = await pageWith({
      tasks: Array.from({ length: 9 }, (_, n) => task(n, { due: LATE })),
      changes: answer(Array.from({ length: 5 }, (_, n) => change(n, `Change ${n}`))),
    });
    expect(cards[0]!.picture!.match(/Task \d/g)).toHaveLength(4);
    expect(cards[0]!.picture).toContain("To do9");
    expect(cards[2]!.picture!.match(/Change \d/g)).toEqual(["Change 0", "Change 1", "Change 2"]);
    expect(cards[2]!.line).toBe("5 open changes");
  });
});

describe("an app with nothing to show", () => {
  it("says so in the picture's place, and Open is still there", async () => {
    const { cards } = await pageWith({ repos: [], status: { configured: true, installation: null } });
    expect(cards.map(({ line, links, instead }) => [line, links, instead])).toEqual([
      ["", ["Open Tasks /tasks"], "No tasks yet"],
      ["", ["Open Designs /design"], "No designs yet"],
      ["Not connected", ["Open Code /code"], "No code here yet"],
    ]);
    expect(cards.map(({ switches }) => switches.length)).toEqual([1, 1, 1]);
  });

  it("says that nothing is open where there was something", async () => {
    const { cards } = await pageWith({ tasks: [task(1, { status: "done", due: LATE })] });
    expect(cards[0]).toMatchObject({ instead: "No open tasks", links: ["Open Tasks /tasks"] });
    expect(cards[2]).toMatchObject({ instead: "No open changes", links: ["Open Code /code"] });
  });

  it("says which one couldn't be read, with a way to try again, and the others stay", async () => {
    app.tree = emptyTree;
    app.sync = "error";
    const failed = await pageWith({ tasks: new Error("no"), changes: new Error("no") });
    expect(failed.cards.map(({ instead, links, switches }) => [instead, links.length, switches.length])).toEqual([
      ["Can't load your tasks.Try again", 1, 1],
      ["Can't load your designs.Try again", 1, 1],
      ["Can't load your changes.Try again", 1, 1],
    ]);
    app.tree = treeOf("Banner");
    const { cards } = await pageWith({ tasks: new Error("no") });
    expect(cards.map(({ instead }) => instead)).toEqual(["Can't load your tasks.Try again", null, "No open changes"]);
  });

  it("has all three cards with their links and switches before anything is known, and says nothing about them", async () => {
    app.tree = emptyTree;
    app.sync = "syncing";
    const at = await appAt("/w/acme/apps");
    at.queryClient.setQueryData(uiSettingsKeys.settings(ACME), { ...older, menu: { hidden: [] } });
    const dom = smallDom(at.drawn(createElement(AppsPage)));
    const cards = dom.querySelectorAll("section");
    expect(cards.map((card) => [card.querySelectorAll("a").length, card.querySelectorAll("[role=switch]").length, card.querySelector("p")!.textContent, card.querySelector("[inert]")!.textContent])).toEqual([
      [2, 1, "", ""],
      [2, 1, "", ""],
      [2, 1, "", ""],
    ]);
  });
});

describe("In your menu", () => {
  it("is on for what is in the person's menu", async () => {
    const { cards } = await pageWith({ hidden: ["design"] });
    expect(cards.flatMap(({ switches }) => switches)).toEqual(["Tasks In your menu true", "Designs In your menu false", "Code In your menu true"]);
  });

  it("flips with a click on its words too", async () => {
    // The browser goes by the label around both.
    const labels = (await pageWith()).cards.map(({ card }) => card.querySelector("label"));
    expect(labels.map((label) => [label?.textContent, label?.querySelectorAll("[role=switch]").length])).toEqual(Array(3).fill(["In your menu", 1]));
  });

  it("isn't there on a server that doesn't keep it", async () => {
    const { cards } = await pageWith({ settings: older });
    expect(cards.map(({ name, switches, links }) => [name, switches, links.length])).toEqual([
      ["Tasks", [], 1],
      ["Designs", [], 1],
      ["Code", [], 1],
    ]);
  });

  it("takes its own app out at once, and puts it back", async () => {
    const at = await appsWith({ hidden: ["code"] });
    const draw = () => {
      app.switches = [];
      at.drawn(createElement(AppsPage));
      return app.switches as SwitchProps[];
    };
    const hidden = () => (at.queryClient.getQueryData(uiSettingsKeys.settings(ACME)) as { menu: { hidden: string[] } }).menu.hidden;
    draw()[0]!.onCheckedChange(false);
    expect(hidden()).toEqual(["code", "tasks"]);
    expect(draw().map(({ checked }) => checked)).toEqual([false, true, false]);
    draw()[2]!.onCheckedChange(true);
    expect(hidden()).toEqual(["tasks"]);
  });
});

describe("an app that isn't in the menu", () => {
  const hidden = ["tasks", "design", "code"];
  const apps = menu.top.filter(({ id }) => hidden.includes(id));

  it("is still in the side panel of Apps, with the name and the address it has in the menu", async () => {
    const at = await appsWith({ hidden });
    const dom = smallDom(at.drawn(createElement(AppsSidePanel)));
    const rows = dom.querySelectorAll("a").map((row) => [row.textContent, row.getAttribute("href"), row.getAttribute("aria-current")]);
    expect(rows).toEqual([["All apps", "/w/acme/apps", "page"], ...apps.map(({ label, path }) => [label, `/w/acme${path}`, null])]);
    expect(rows).toHaveLength(4);
  });

  it("opens by its address, and stays the open section", async () => {
    const pages = { "/tasks/due": "tasks", "/tasks/all": "tasks", "/design": "design", "/design/q4-deck-2nd5kw1x0m": "design", "/code/open": "code" };
    for (const [path, section] of Object.entries(pages)) {
      const at = await appsWith({ hidden }, `/w/acme${path}`);
      expect(at.address().split("?")[0]).toBe(path);
      expect(activeActivityId(at.router.state.matches)).toBe(section);
      expect(at.says(useMenuApps).hidden).toEqual(hidden);
    }
  });

  it("is still found with ⌘K", async () => {
    const at = await appsWith({ hidden });
    const navigation = commandSources.find(({ id }) => id === "navigation")!;
    for (const { label } of apps) expect(at.says(() => navigation.useGroups(label))[0]!.entries.map((entry) => entry.label)).toContain(label);
  });
});
