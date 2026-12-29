import { describe, expect, it } from "vitest";
import { at, pathIn, urlIn } from "@/lib/links";
import { IDS, itemsTree } from "../fixtures";
import { itemFromHref, opensHere, pathOfHref, pathsIn, taskKeyOf, taskKeysIn, workspacePathOf } from "../item-links";

const ORIGIN = "https://app.acme.example";
const place = { origin: ORIGIN, slug: "acme" };
const ID = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const COMPACT = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";
const OTHER = "0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41";

/** An item's absolute address in Acme, as the API's tools give it. */
const url = (target: Parameters<typeof urlIn>[1]) => urlIn("acme", target, ORIGIN);

describe("which links are the workspace's items", () => {
  it("reads every kind and its ids from the app's own addresses", () => {
    expect(itemFromHref(url(at.task({ id: "MKT-1", title: "Find 10 social media videos" })), place)).toEqual({ kind: "task", taskId: "MKT-1" });
    expect(itemFromHref(url(at.task({ id: "MKT-12" })), place)).toEqual({ kind: "task", taskId: "MKT-12" });
    expect(itemFromHref(url(at.project({ id: ID, name: "Spring launch" })), place)).toEqual({ kind: "project", projectId: ID });
    expect(itemFromHref(url(at.file({ id: ID, name: "Launch plan.md" })), place)).toEqual({ kind: "node", nodeId: ID });
    expect(itemFromHref(url(at.chat({ id: ID, title: "Q4 renewals" })), place)).toEqual({ kind: "chat", chatId: ID });
    expect(itemFromHref(url(at.routine({ id: ID, name: "Weekly digest" })), place)).toEqual({ kind: "routine", routineId: ID });
    expect(itemFromHref(url(at.editRoutine({ id: ID, name: "Weekly digest" })), place)).toEqual({ kind: "routine", routineId: ID });
    expect(itemFromHref(url(at.database({ id: ID, name: "Prod database" })), place)).toEqual({ kind: "database", sourceId: ID });
    expect(itemFromHref(url(at.table({ id: ID, name: "Prod database" }, "public.contacts")), place)).toEqual({
      kind: "table",
      sourceId: ID,
      tableId: "public.contacts",
    });
    expect(itemFromHref(url(at.pluginAccount({ id: ID, handle: "hello@acme.example" })), place)).toEqual({ kind: "account", accountId: ID });
    // A design open in Design is its node, as its file address is, and its old preview address (2026-12-06).
    expect(itemFromHref(url(at.design({ id: ID, name: "Social posts" })), place)).toEqual({ kind: "node", nodeId: ID });
    expect(itemFromHref(url(at.file({ id: ID, name: "Social posts" })), place)).toEqual({ kind: "node", nodeId: ID });
    expect(itemFromHref(`${ORIGIN}/w/acme/files/social-posts-${COMPACT}/preview`, place)).toEqual({ kind: "node", nodeId: ID });
  });

  it("matches the addresses the API builds (apps/api/src/common/lib/app-links.ts)", () => {
    expect(itemFromHref(`${ORIGIN}/w/acme/tasks/MKT-1/find-10-social-media-videos`, place)).toEqual({ kind: "task", taskId: "MKT-1" });
    expect(itemFromHref(`${ORIGIN}/w/acme/files/social-posts-${COMPACT}`, place)).toEqual({ kind: "node", nodeId: ID });
    expect(itemFromHref(`${ORIGIN}/w/acme/plugins/accounts/hello-acme-example-${COMPACT}`, place)).toEqual({ kind: "account", accountId: ID });
    // An account's address from before it moved to the Plugins activity.
    expect(itemFromHref(`${ORIGIN}/w/acme/settings/plugins/accounts/hello-acme-example-${COMPACT}`, place)).toEqual({ kind: "account", accountId: ID });
    expect(itemFromHref(`${ORIGIN}/w/acme/tables/prod-${COMPACT}/sales.orders`, place)).toEqual({ kind: "table", sourceId: ID, tableId: "sales.orders" });
    // A path without the origin, and an old link's whole UUID, are the same items.
    expect(itemFromHref(`/w/acme/chats/${ID}`, place)).toEqual({ kind: "chat", chatId: ID });
    // Query strings and fragments don't change what a page shows.
    expect(itemFromHref(`${ORIGIN}/w/acme/projects/spring-launch-${COMPACT}?tab=tasks#top`, place)).toEqual({ kind: "project", projectId: ID });
  });

  it("leaves lists, other pages and addresses without an id as links", () => {
    for (const target of [at.home(), at.tasks(), at.dueTasks(), at.allTasks(), at.allProjects(), at.team({ id: ID, name: "Marketing" }), at.chats(), at.routines(), at.pausedRoutines(), at.newRoutine(), at.plugins(), at.githubPlugin(), at.connectPostgres(), at.inbox(), at.settings("members"), at.map()]) {
      expect(itemFromHref(url(target), place), pathIn("acme", target)).toBeNull();
    }
    expect(itemFromHref(`${ORIGIN}/w/acme/files/launch-plan`, place)).toBeNull();
    expect(itemFromHref(url(at.designs()), place)).toBeNull();
    expect(itemFromHref(`${ORIGIN}/w/acme/design/social-posts`, place)).toBeNull();
    expect(itemFromHref(`${ORIGIN}/w/acme/design/social-posts-${COMPACT}/more`, place)).toBeNull();
    expect(itemFromHref(`${ORIGIN}/w/acme/files/social-posts-${COMPACT}/history`, place)).toBeNull();
    expect(itemFromHref(`${ORIGIN}/w/acme/tasks/MKT-1/title/more`, place)).toBeNull();
    expect(itemFromHref(`${ORIGIN}/w/acme/routines/teams/marketing-${COMPACT}`, place)).toBeNull();
    expect(itemFromHref(null, place)).toBeNull();
    expect(itemFromHref("", place)).toBeNull();
  });

  it("leaves another workspace's and another site's links as links", () => {
    expect(itemFromHref(`${ORIGIN}/w/acme-labs/tasks/MKT-1`, place)).toBeNull();
    expect(itemFromHref(`https://acme.example/w/acme/tasks/MKT-1`, place)).toBeNull();
    expect(itemFromHref(`//evil.example/w/acme/tasks/MKT-1`, place)).toBeNull();
    expect(itemFromHref(`http://app.acme.example/w/acme/tasks/MKT-1`, place)).toBeNull();
    expect(itemFromHref(`${ORIGIN}/tasks/MKT-1`, place)).toBeNull();
    expect(itemFromHref("mailto:hello@acme.example", place)).toBeNull();
    expect(itemFromHref(`${ORIGIN}/w/acme/chats/${OTHER}`, { ...place, slug: "acme-labs" })).toBeNull();
  });

  it("gives the router the app path of an absolute link", () => {
    expect(pathOfHref(`${ORIGIN}/w/acme/tasks/MKT-1?x=1#y`, ORIGIN)).toBe("/w/acme/tasks/MKT-1?x=1#y");
  });
});

describe("fallbacks for agents that don't link", () => {
  const prefixes = new Set(["MKT", "FIN"]);

  it("finds task keys whose prefix is a team's, in running text", () => {
    expect(taskKeysIn("It's MKT-1, and FIN-12 after it; COVID-19 and UTF-8 are not tasks.", prefixes)).toEqual([
      { start: 5, end: 10, key: "MKT-1" },
      { start: 16, end: 22, key: "FIN-12" },
    ]);
    // Not inside a longer key or word, not lower case.
    expect(taskKeysIn("XMKT-1 MKT-1-2 mkt-1 MKT-1a", prefixes)).toEqual([]);
    expect(taskKeysIn("(MKT-01).", prefixes)).toEqual([{ start: 1, end: 7, key: "MKT-1" }]);
    expect(taskKeysIn("MKT-1", new Set())).toEqual([]);
  });

  it("reads inline code that is one task key", () => {
    expect(taskKeyOf("MKT-1", prefixes)).toBe("MKT-1");
    expect(taskKeyOf(" FIN-3 ", prefixes)).toBe("FIN-3");
    expect(taskKeyOf("MKT-1 MKT-2", prefixes)).toBeNull();
    expect(taskKeyOf("OPS-1", prefixes)).toBeNull();
  });

  it("reads inline code that may be a workspace path", () => {
    expect(workspacePathOf("/Marketing/tasks/MKT-1 Find 10 social media videos for marketing inspiration.md")).toBe(
      "/Marketing/tasks/MKT-1 Find 10 social media videos for marketing inspiration.md",
    );
    expect(workspacePathOf("/Marketing/campaigns/")).toBe("/Marketing/campaigns");
    expect(workspacePathOf("/Marketing")).toBe("/Marketing");
    for (const text of ["Marketing/campaigns", "//cdn.example/x", "/General/../x", "/a//b", "/", "npm run dev", "/a\nb"]) expect(workspacePathOf(text), text).toBeNull();
  });
});

describe("clicks", () => {
  const click = (extra: Partial<Parameters<typeof opensHere>[0]> = {}) => ({
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    ...extra,
  });

  it("opens a plain click here, and leaves ⌘, Ctrl, Shift, Alt and the middle button to the browser", () => {
    expect(opensHere(click())).toBe(true);
    expect(opensHere(click({ metaKey: true }))).toBe(false);
    expect(opensHere(click({ ctrlKey: true }))).toBe(false);
    expect(opensHere(click({ shiftKey: true }))).toBe(false);
    expect(opensHere(click({ altKey: true }))).toBe(false);
    expect(opensHere(click({ button: 1 }))).toBe(false);
    expect(opensHere(click({ defaultPrevented: true }))).toBe(false);
  });
});

describe("paths in running text", () => {
  const tree = itemsTree();
  const paths = (text: string) => pathsIn(text, tree).map(({ start, end, node }) => [text.slice(start, end), node.id]);

  it("ends each name where the tree's name ends, spaces and full stops included", () => {
    expect(paths("Follow /Marketing/campaigns/Launch plan.md. Then stop.")).toEqual([["/Marketing/campaigns/Launch plan.md", IDS.launchPlan]]);
    expect(paths("(/Marketing/campaigns), /Marketing/Projects/Spring launch/ holds the rest")).toEqual([
      ["/Marketing/campaigns", IDS.campaigns],
      ["/Marketing/Projects/Spring launch/", IDS.springLaunch],
    ]);
    // A project whose folder's name starts another one's.
    expect(paths("/Marketing/Projects/Spring launch/Social posts/design.json")).toEqual([["/Marketing/Projects/Spring launch/Social posts/design.json", IDS.manifest]]);
  });

  it("reads names in any case, as the tree does", () => {
    expect(paths("/marketing/campaigns/launch plan.md")).toEqual([["/marketing/campaigns/launch plan.md", IDS.launchPlan]]);
  });

  it("leaves other slashes alone", () => {
    for (const text of [
      "/Marketing",
      "/pricing",
      "and/or",
      "https://acme.example/Marketing/campaigns",
      "src/Marketing/campaigns",
      "../Marketing/campaigns",
      "/Marketing/campaigns/missing.md",
      "/Marketing/campaigns-old",
      "/Marketing//campaigns",
    ]) {
      expect(paths(text), text).toEqual([]);
    }
  });

  it("finds nothing before the tree is read", () => {
    expect(pathsIn("/Marketing/campaigns", { ...tree, loaded: false })).toEqual([]);
  });
});
