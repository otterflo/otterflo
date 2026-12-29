import { describe, expect, it } from "vitest";
import { at } from "@/lib/links";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { tableTabId } from "@/features/sources/table-tab";
import { fullTree, node } from "@/test/fixtures";
import { itemOfRef, needsLookup, openingHref, openingOf, ownOpening, projectTasksOpening, taskFileOf, type ActivityId, type OpenItem } from "../open-item";

/*
 * Where an item opens (contracts/web-addresses.md, "Where things open"): in the activity the
 * person is in when it can show the item, else in the item's own activity. Every activity against
 * every kind of item.
 */

const PROJECT = "7a1b2c3d-1111-4222-8333-444455556666";
const PROJECT_HEX = "7a1b2c3d111142228333444455556666";
const CHAT = "5e6f7a8b-3333-4444-8555-666677778888";
const CHAT_HEX = "5e6f7a8b333344448555666677778888";
const ROUTINE = "9d8c7b6a-2222-4333-8444-555566667777";
const ROUTINE_HEX = "9d8c7b6a222243338444555566667777";
const SOURCE = "0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41";
const SOURCE_HEX = "0b9c6c1e5a8d4f5e9b512d1f0c8e7a41";
const ACCOUNT = "1a2b3c4d-1111-4222-8333-444455556666";
const ACCOUNT_HEX = "1a2b3c4d111142228333444455556666";

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "tf", name: "tasks", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "t1", name: "MKT-1 Find leads.md", parentId: "tf", rootId: "m" }),
    node({ id: "launch", name: "Spring launch", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "pmd", name: "project.md", parentId: "launch", rootId: "m" }),
    // A design marked by its design.json, and a file inside it.
    node({ id: "p", name: "Social posts", kind: "folder", parentId: "launch", rootId: "m" }),
    node({ id: "pm", name: "design.json", parentId: "p", rootId: "m" }),
    node({ id: "pab", name: "artboards", kind: "folder", parentId: "p", rootId: "m" }),
    node({ id: "pa1", name: "instagram-post.html", parentId: "pab", rootId: "m" }),
    node({ id: "brief", name: "brief.md", parentId: "launch", rootId: "m" }),
    node({ id: "f", name: "Photos", kind: "folder", parentId: "m", rootId: "m" }),
  ]),
);

const items = {
  task: { kind: "task", id: "MKT-1", title: "Find leads", file: { id: "t1", name: "MKT-1 Find leads.md" } },
  project: { kind: "project", project: { id: PROJECT, name: "Spring launch" }, folder: { id: "launch", name: "Spring launch" } },
  file: { kind: "node", node: tree.nodes.get("brief")! },
  folder: { kind: "node", node: tree.nodes.get("f")! },
  design: { kind: "node", node: tree.nodes.get("p")! },
  inDesign: { kind: "node", node: tree.nodes.get("pa1")! },
  newDesign: { kind: "design", design: { id: "new", name: "Launch ads" } },
  chat: { kind: "chat", chat: { id: CHAT, title: "Q4 renewals" } },
  routine: { kind: "routine", routine: { id: ROUTINE, name: "Weekly digest" } },
  database: { kind: "database", source: { id: SOURCE, name: "Prod database" } },
  account: { kind: "account", account: { id: ACCOUNT, handle: "hello@acme.example" } },
  table: { kind: "table", source: { id: SOURCE, name: "Prod database" }, tableId: "public.contacts" },
} satisfies Record<string, OpenItem>;

type Kind = keyof typeof items;

/** Where each kind of item opens from an activity: the activity, and the address a link to it shows. */
function where(from: ActivityId, chat: string | null = null): Record<Kind, [string, string]> {
  const out = {} as Record<Kind, [string, string]>;
  for (const [kind, item] of Object.entries(items) as Array<[Kind, OpenItem]>) {
    const opening = openingOf(from, item, { tree, chat });
    out[kind] = [opening.activity, openingHref("acme", opening)];
  }
  return out;
}

/** Each item's own activity, from anywhere that can't show it. */
const OWN: Record<Kind, [string, string]> = {
  task: ["tasks", "/w/acme/tasks/MKT-1/find-leads"],
  project: ["tasks", `/w/acme/projects/spring-launch-${PROJECT_HEX}`],
  file: ["files", "/w/acme/files/brief-brief"],
  folder: ["files", "/w/acme/files/photos-f"],
  design: ["design", "/w/acme/design/social-posts-p"],
  inDesign: ["design", "/w/acme/design/social-posts-p"],
  newDesign: ["design", "/w/acme/design/launch-ads-new"],
  chat: ["chats", `/w/acme/chats/q4-renewals-${CHAT_HEX}`],
  routine: ["routines", `/w/acme/routines/weekly-digest-${ROUTINE_HEX}`],
  database: ["plugins", `/w/acme/plugins/prod-database-${SOURCE_HEX}`],
  account: ["plugins", `/w/acme/plugins/accounts/hello-acme-example-${ACCOUNT_HEX}`],
  table: ["files", `/w/acme/tables/prod-database-${SOURCE_HEX}/public.contacts`],
};

describe("where an item opens", () => {
  it("from Files: every file in Files (a task's page, a design's editor), folders in its tree, chats beside", () => {
    expect(where("files")).toEqual({
      ...OWN,
      task: ["files", "/w/acme/files/mkt-1-find-leads-t1"],
      project: ["files", "/w/acme/files/spring-launch-launch"],
      design: ["files", "/w/acme/files/social-posts-p"],
      inDesign: ["files", "/w/acme/files/social-posts-p"],
      newDesign: ["files", "/w/acme/files/launch-ads-new"],
      chat: ["files", `/w/acme?chat=${CHAT}`],
    });
  });

  it("from Tasks: tasks and projects there, everything else in its own activity", () => {
    expect(where("tasks")).toEqual(OWN);
  });

  it("from Design: designs there, everything else in its own activity", () => {
    expect(where("design")).toEqual(OWN);
  });

  it("from Chats, Search, the Inbox, Routines, Plugins, Settings or nowhere: each in its own activity", () => {
    for (const from of ["chats", "search", "inbox", "routines", "plugins", "settings", null]) expect(where(from), String(from)).toEqual(OWN);
  });

  it("keeps a file named in a chat beside that chat: in Files from Files, in Chats from Chats, its link always to its own page", () => {
    const fromFiles = where("files", CHAT);
    expect(fromFiles.task).toEqual(["files", `/w/acme/files/mkt-1-find-leads-t1?chat=${CHAT}`]);
    expect(fromFiles.design).toEqual(["files", `/w/acme/files/social-posts-p?chat=${CHAT}`]);
    expect(fromFiles.file).toEqual(["files", `/w/acme/files/brief-brief?chat=${CHAT}`]);
    expect(fromFiles.table).toEqual(["files", `/w/acme/tables/prod-database-${SOURCE_HEX}/public.contacts?chat=${CHAT}`]);
    const fromChats = where("chats", CHAT);
    expect(fromChats.file).toEqual(["chats", `/w/acme/files/brief-brief?chat=${CHAT}`]);
    expect(fromChats.design).toEqual(["chats", `/w/acme/design/social-posts-p?chat=${CHAT}`]);
    expect(fromChats.inDesign).toEqual(["chats", `/w/acme/design/social-posts-p?chat=${CHAT}`]);
    expect(fromChats.table).toEqual(["chats", `/w/acme/tables/prod-database-${SOURCE_HEX}/public.contacts?chat=${CHAT}`]);
    // A folder shows in Files' tree.
    expect(fromChats.folder).toEqual(["files", `/w/acme/files/photos-f?chat=${CHAT}`]);
  });

  it("takes the chat an item was named in along to the item's own page", () => {
    for (const from of ["chats", "tasks", "design", "inbox", null]) {
      const opened = where(from, CHAT);
      for (const kind of ["task", "project", "routine", "database", "account"] as const) {
        expect(opened[kind], `${kind} from ${from}`).toEqual([OWN[kind][0], `${OWN[kind][1]}?chat=${CHAT}`]);
      }
    }
    expect(where("tasks", CHAT).design).toEqual(["design", `${OWN.design[1]}?chat=${CHAT}`]);
    expect(where("design", CHAT).file).toEqual(["files", `${OWN.file[1]}?chat=${CHAT}`]);
  });

  it("says how: a page, something beside a chat on Chats, a folder shown in Files' tree, a chat beside the page", () => {
    const context = { tree, chat: CHAT };
    expect(openingOf("files", items.task, context)).toEqual({ how: "go", activity: "files", to: at.file(items.task.file), file: "t1", chat: CHAT });
    expect(openingOf("files", items.design, context)).toEqual({ how: "go", activity: "files", to: at.file(tree.nodes.get("p")!), file: "p", chat: CHAT });
    expect(openingOf("files", items.folder, context)).toEqual({ how: "reveal", activity: "files", folder: "f", link: at.file(tree.nodes.get("f")!) });
    expect(openingOf("files", items.project, context)).toEqual({ how: "reveal", activity: "files", folder: "launch", link: at.file(items.project.folder) });
    // From elsewhere a folder opens Files at its home, shown in the tree, beside the chat it was named in.
    expect(openingOf("chats", items.folder, context)).toEqual({ how: "go", activity: "files", to: at.home(), reveal: "f", link: at.file(tree.nodes.get("f")!), chat: CHAT });
    expect(openingOf("search", items.design, context)).toEqual({ how: "go", activity: "design", to: at.design(tree.nodes.get("p")!), chat: CHAT });
    // On Chats the person stays: the tab it would have in Files opens beside the chat.
    expect(openingOf("chats", items.file, context)).toEqual({ how: "atChat", activity: "chats", chat: CHAT, file: "brief", link: at.file(tree.nodes.get("brief")!) });
    expect(openingOf("chats", items.inDesign, context)).toEqual({ how: "atChat", activity: "chats", chat: CHAT, file: "p", link: at.design(tree.nodes.get("p")!) });
    expect(openingOf("chats", items.table, context)).toMatchObject({ how: "atChat", file: tableTabId(SOURCE, "public.contacts") });
    // Picked from the list or in ⌘K, not from a chat: Files, as from anywhere else.
    expect(openingOf("chats", items.file, { tree })).toEqual({ how: "go", activity: "files", to: at.file(tree.nodes.get("brief")!), file: "brief" });
  });

  it("shows a chat beside the page, wherever the person is; a link to it leads to its own page, in Files to the chat there", () => {
    for (const from of ["files", "tasks", "design", "chats", "inbox", "plugins", null]) {
      expect(openingOf(from, items.chat, { tree }), String(from)).toEqual({ how: "beside", activity: from === "files" ? "files" : "chats", chat: CHAT, link: at.chat(items.chat.chat) });
    }
    // "Open in Chats" says so.
    expect(ownOpening(items.chat, { tree })).toEqual({ how: "go", activity: "chats", to: at.chat(items.chat.chat) });
  });

  it("opens a task or a project in Tasks from Files when Files doesn't know its file or folder", () => {
    expect(openingOf("files", { kind: "task", id: "MKT-1", file: null }, { tree })).toEqual(ownOpening({ kind: "task", id: "MKT-1" }, { tree }));
    expect(openingOf("files", { kind: "project", project: { id: PROJECT }, folder: null }, { tree }).activity).toBe("tasks");
    // Undefined means not looked up yet: Files looks first (./use-open-item.ts).
    expect(needsLookup("files", { kind: "task", id: "MKT-1" })).toBe(true);
    expect(needsLookup("files", { kind: "project", project: { id: PROJECT } })).toBe(true);
    expect(needsLookup("files", items.task)).toBe(false);
    expect(needsLookup("files", { kind: "task", id: "MKT-1", file: null })).toBe(false);
    expect(needsLookup("chats", { kind: "task", id: "MKT-1" })).toBe(false);
    expect(needsLookup("tasks", { kind: "project", project: { id: PROJECT } })).toBe(false);
    expect(needsLookup("files", items.chat)).toBe(false);
  });

  it("opens the Guide on its own page, a team folder's part with its team, the chat it was named in beside it", () => {
    for (const from of ["files", "chats", "tasks", null] as ActivityId[]) {
      const whole = openingOf(from, { kind: "guide", teamId: null }, { tree, chat: CHAT });
      expect(whole, String(from)).toMatchObject({ how: "go", activity: "files", to: at.guide(), chat: CHAT });
      expect(openingHref("acme", whole)).toBe(`/w/acme/guide?chat=${CHAT}`);
      expect(openingHref("acme", openingOf(from, { kind: "guide", teamId: "m" }, { tree, chat: null }))).toBe("/w/acme/guide?team=m");
    }
  });

  it("takes a node the tree doesn't have yet as a file", () => {
    const missing: OpenItem = { kind: "node", node: { id: "gone", name: "Old notes.md" } };
    expect(openingHref("acme", openingOf("files", missing, { tree }))).toBe("/w/acme/files/old-notes-gone");
    expect(openingHref("acme", openingOf("design", missing, { tree }))).toBe("/w/acme/files/old-notes-gone");
    // Unless it says it is a folder.
    expect(openingOf("files", { kind: "node", node: { id: "new", name: "Drafts", kind: "folder" } }, { tree }).how).toBe("reveal");
  });
});

describe("a task's file", () => {
  it("is the tree's node by id, else by path, else what the API said", () => {
    expect(taskFileOf({ nodeId: "t1", path: "/Marketing/tasks/old name.md" }, tree)).toEqual({ id: "t1", name: "MKT-1 Find leads.md" });
    expect(taskFileOf({ nodeId: null, path: "/Marketing/tasks/MKT-1 Find leads.md" }, tree)).toEqual({ id: "t1", name: "MKT-1 Find leads.md" });
    expect(taskFileOf({ nodeId: "elsewhere", path: "/Sales/tasks/SAL-2 Call back.md" }, tree)).toEqual({ id: "elsewhere", name: "SAL-2 Call back.md" });
    expect(taskFileOf({ nodeId: null, path: "/Sales/tasks/SAL-2 Call back.md" }, tree)).toBeNull();
  });
});

describe("what a link names", () => {
  it("is something to open: a task, a project, a node of the tree (with its name when the tree has it), a chat, a routine, a plugin, a table", () => {
    expect(itemOfRef({ kind: "task", taskId: "MKT-1" }, tree)).toEqual({ kind: "task", id: "MKT-1" });
    expect(itemOfRef({ kind: "project", projectId: PROJECT }, tree)).toEqual({ kind: "project", project: { id: PROJECT } });
    expect(itemOfRef({ kind: "node", nodeId: "p" }, tree)).toEqual({ kind: "node", node: tree.nodes.get("p") });
    expect(itemOfRef({ kind: "node", nodeId: "gone" }, tree)).toEqual({ kind: "node", node: { id: "gone" } });
    expect(itemOfRef({ kind: "chat", chatId: CHAT }, tree)).toEqual({ kind: "chat", chat: { id: CHAT } });
    expect(itemOfRef({ kind: "routine", routineId: ROUTINE }, tree)).toEqual({ kind: "routine", routine: { id: ROUTINE } });
    expect(itemOfRef({ kind: "database", sourceId: SOURCE }, tree)).toEqual({ kind: "database", source: { id: SOURCE } });
    expect(itemOfRef({ kind: "account", accountId: ACCOUNT }, tree)).toEqual({ kind: "account", account: { id: ACCOUNT } });
    expect(itemOfRef({ kind: "table", sourceId: SOURCE, tableId: "public.contacts" }, tree)).toEqual({ kind: "table", source: { id: SOURCE }, tableId: "public.contacts" });
  });
});

describe("a project's Tasks tab", () => {
  it("opens in Tasks with the tab in the address, the chat beside it after", () => {
    const opening = projectTasksOpening({ id: PROJECT, name: "Spring launch" });
    expect(opening).toMatchObject({ how: "go", activity: "tasks", search: { tab: "tasks" } });
    expect(openingHref("acme", opening)).toBe(`/w/acme/projects/spring-launch-${PROJECT_HEX}?tab=tasks`);
    expect(openingHref("acme", { ...opening, chat: CHAT })).toBe(`/w/acme/projects/spring-launch-${PROJECT_HEX}?tab=tasks&chat=${CHAT}`);
  });
});

describe("a code change", () => {
  const MOUNT = "1b77c0de-0000-4000-8000-0000000000aa";
  const MOUNT_HEX = "1b77c0de0000400080000000000000aa";

  it("opens in Code from everywhere, also from Chats, and takes the chat along", () => {
    const mount = { id: MOUNT, repo: "api" };
    for (const from of ["files", "tasks", "code", "plugins", "chats", null] as ActivityId[]) {
      const pull = openingOf(from, { kind: "pull", mountId: MOUNT, number: 318, repo: "api" }, { tree, chat: CHAT });
      expect(pull).toEqual({ how: "go", activity: "code", to: at.pull(mount, 318), chat: CHAT });
      const work = openingOf(from, { kind: "change", mountId: MOUNT, repo: "api", from: { chatId: CHAT }, tab: "turns", turn: "run-1:2" }, { tree, chat: CHAT });
      expect(work).toEqual({ how: "go", activity: "code", to: at.branch(mount, { chatId: CHAT }, "turns"), search: { turn: "run-1:2" }, chat: CHAT });
    }
  });

  it("opens a pull request's code at a file, wherever it is named", () => {
    const item: OpenItem = { kind: "pull", mountId: MOUNT, number: 318, tab: "files", path: "src/app.ts" };
    expect(openingHref("acme", ownOpening(item, { tree }))).toBe(`/w/acme/repos/${MOUNT_HEX}/pulls/318/files?path=src%2Fapp.ts`);
    expect(openingOf("chats", item, { tree, chat: CHAT })).toMatchObject({ how: "go", activity: "code", chat: CHAT, search: { path: "src/app.ts" } });
  });
});
