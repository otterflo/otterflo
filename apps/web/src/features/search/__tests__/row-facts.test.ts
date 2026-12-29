import { describe, expect, it } from "vitest";
import type { ChatWork, ChatWorkById } from "@/features/chats/chat-work";
import { placesOf } from "@/features/files/home/place";
import type { TaskSummary } from "@/features/tasks/types";
import type { Chat, Team } from "@/lib/api/types";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import { chatFacts, fileFacts, resultFacts, taskFacts, taskLabel, waitingThings, wayTo, type Found, type RowFacts, type RowWorld } from "../row-facts";

/* What a row of ⌘K says besides a name: how the thing stands, its team folder, and when it changed. */

const BLAKE = "u-blake";
const RILEY = "u-riley";
const OWN = "0f2b6c1e-7a53-8c1d-9e4f-2b7d90c1aa10";
const THEIRS = "5d1e8a40-1c22-8f3a-a6b7-91c0d2e3f4a5";
const NOW = new Date(2026, 11, 27, 15, 0);
const TODAY = new Date(2026, 11, 27, 8, 51).toISOString();
const WEEKS_AGO = new Date(2026, 11, 3, 9, 0).toISOString();

const CS = { id: "t-cs", name: "Customer Success", rootId: "r-cs" } as Team;
const by = { userId: BLAKE, name: "Blake Parker", agent: null };
let nodes: TreeNode[] = [];
function add(id: string, parentId: string | null, name: string, kind: "file" | "folder", updatedAt = WEEKS_AGO, rootId?: string): TreeNode {
  const parent = nodes.find((node) => node.id === parentId);
  const node: TreeNode = { id, parentId, rootId: rootId ?? parent?.rootId ?? id, kind, name, path: `${parent?.path ?? ""}/${name}`, updatedAt, updatedBy: by };
  nodes.push(node);
  return node;
}

nodes = [];
add("r-cs", null, "Customer Success", "folder");
const help = add("help", "r-cs", "Help center", "folder");
const article = add("article", help.id, "exports.md", "file", TODAY);
const launch = add("launch", "r-cs", "Spring launch", "folder");
const project = add("project", launch.id, "project.md", "file", TODAY);
const tasks = add("tasks", "r-cs", "tasks", "folder");
const taskFile = add("cs-34", tasks.id, "CS-34.md", "file", TODAY);
const post = add("post", "r-cs", "Launch post.design", "folder");
add("canvas", post.id, "canvas.html", "file", TODAY);
add(OWN, null, "Private", "folder");
const own = add("own", OWN, "ideas.md", "file");
add(THEIRS, null, "Private", "folder");
const shared = add("shared", THEIRS, "offer.md", "file");
const tree = loadTree(emptyTree, { full: true, cursor: "1", removed: [], nodes });

const task = (extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id: "CS-34",
  title: "Email the four customers",
  status: "in_progress",
  priority: "none",
  assignee: { type: "user", id: RILEY, name: "Riley Moore" },
  labels: [],
  due: null,
  rank: "a0",
  teamId: CS.id,
  projectId: null,
  path: taskFile.path,
  nodeId: taskFile.id,
  updatedAt: TODAY,
  error: null,
  running: null,
  lastRun: null,
  ...extra,
});

const chat = (extra: Partial<Chat> = {}): Chat => ({
  id: "c1",
  workspaceId: "ws",
  title: "Exports email",
  createdBy: BLAKE,
  access: "owner",
  memberCount: 0,
  activeRun: null,
  createdAt: WEEKS_AGO,
  updatedAt: TODAY,
  ...extra,
});

const about = (node: TreeNode, kind: "file" | "project" = "file"): ChatWork => ({
  chatId: "c1",
  about: { kind, name: node.name, path: node.path, nodeId: node.id, teamId: node.rootId === "r-cs" ? CS.id : null, mountId: null, branch: null },
  changes: null,
  pullRequest: null,
});
const asks = { target: { chatId: "c1" }, status: "waiting_approval" as const, waiting: { kind: "approval" as const, label: "Send the email" }, startedBy: { userId: BLAKE, name: "Blake Parker" } };

const world = (extra: Partial<RowWorld> = {}): RowWorld => ({
  tree,
  places: placesOf(tree, new Map([[CS.rootId, CS]])),
  reader: { me: BLAKE, asks: new Map() },
  taskOf: () => undefined,
  chats: [],
  work: {},
  running: [],
  now: NOW,
  ...extra,
});
const words = (facts: RowFacts) => (facts.tags ?? []).map((tag) => `${tag.tone}: ${tag.text}`);
const waitsOn = (work: ChatWork): Partial<RowWorld> => ({ chats: [chat()], work: { c1: work } as ChatWorkById, running: [asks] });

describe("a file's row", () => {
  it("says its team folder, the time it changed, and in its tooltip the way to it", () => {
    expect(fileFacts(article, world())).toMatchObject({
      tags: [],
      place: { name: "Customer Success", path: "Customer Success / Help center" },
      time: "8:51 AM",
      tip: "Customer Success / Help center / exports.md",
    });
  });

  it("is in Private when it is the reader's own, and shared with them when it is someone else's", () => {
    expect(fileFacts(own, world())).toMatchObject({ place: { name: "Private" }, tip: "Private / ideas.md" });
    expect(fileFacts(shared, world()).place?.name).toBe("Shared with you");
  });

  it("waits for the reader when a chat that does is about it", () => {
    expect(words(fileFacts(article, world(waitsOn(about(article)))))).toEqual(["amber: Waiting for you"]);
    expect(words(fileFacts(own, world(waitsOn(about(article)))))).toEqual([]);
    // Someone else's question: nobody is told it waits for them.
    const theirs = { ...asks, waiting: null, startedBy: { userId: RILEY, name: "Riley Moore" } };
    expect(words(fileFacts(article, world({ ...waitsOn(about(article)), running: [theirs] })))).toEqual([]);
  });

  it("is a project's page: it waits when the project does, and is where the project is", () => {
    expect(wayTo(project, tree)).toBe("Customer Success");
    expect(fileFacts(project, world())).toMatchObject({ place: { name: "Customer Success" }, tip: "Customer Success" });
    expect(words(fileFacts(project, world(waitsOn(about(project, "project")))))).toEqual(["amber: Waiting for you"]);
  });

  it("is a task's file: it says how the task stands", () => {
    expect(words(fileFacts(taskFile, world({ taskOf: (node) => (node.id === taskFile.id ? task() : undefined) })))).toEqual(["gray: In progress"]);
  });

  it("is a design, a folder, that changed when the newest file in it did", () => {
    expect(fileFacts(post, world()).time).toBe("8:51 AM");
    expect(fileFacts(help, world()).time).toBe("Dec 3");
  });
});

describe("a task's row", () => {
  it("says what the task's card says, else the column it is in", () => {
    expect(taskFacts(task(), world())).toMatchObject({ place: { name: "Customer Success" }, time: "8:51 AM", tip: "CS-34 Email the four customers" });
    expect(words(taskFacts(task(), world()))).toEqual(["gray: In progress"]);
    expect(words(taskFacts(task({ status: "in_review", reviewer: { type: "user", id: BLAKE, name: "Blake Parker" } }), world()))).toEqual(["amber: Waiting for you"]);
    expect(words(taskFacts(task({ status: "in_review", reviewer: { type: "user", id: RILEY, name: "Riley Moore" } }), world()))).toEqual(["gray: Riley reviews"]);
    expect(words(taskFacts(task({ status: null }), world()))).toEqual([]);
  });

  it("begins with its ID only while that is what is typed", () => {
    expect(taskLabel("CS-34", "Email the four customers", "email")).toBe("Email the four customers");
    expect(taskLabel("CS-34", "Email the four customers", "cs-3")).toBe("CS-34 Email the four customers");
    expect(taskLabel("CS-34", "Email the four customers", " CS-34 ")).toBe("CS-34 Email the four customers");
    // One letter is in most IDs.
    expect(taskLabel("CS-34", "Email the four customers", "c")).toBe("Email the four customers");
    expect(taskLabel(null, "Email the four customers", "cs-3")).toBe("Email the four customers");
  });
});

describe("a chat's row", () => {
  it("has its side panel row's tags, and the folder of what it is about", () => {
    const changed: ChatWork = { ...about(article), changes: { added: 9, removed: 2, files: 1 } };
    const facts = chatFacts(chat(), world({ work: { c1: changed } }));
    expect(facts).toMatchObject({ place: { name: "Customer Success" }, time: "8:51 AM", working: false });
    expect(facts.tags?.map((tag) => tag.text)).toEqual(["+9", "−2"]);
    expect(words(chatFacts(chat(), world(waitsOn(changed))))).toEqual(["amber: Waiting for you"]);
  });

  it("says an agent works on it, and has no folder when it is about nothing", () => {
    const running = { ...asks, status: "running" as const, waiting: null };
    expect(chatFacts(chat(), world({ running: [running] }))).toMatchObject({ working: true, tags: [], place: undefined });
    expect(chatFacts(chat(), world({ work: { c1: about(own) } })).place?.name).toBe("Private");
  });
});

describe("what search found", () => {
  const found = (extra: Partial<Found>): Found => ({ kind: "file", title: "exports.md", path: article.path, nodeId: article.id, taskId: null, chatId: null, teamId: CS.id, status: null, updatedAt: WEEKS_AGO, ...extra });

  it("reads as the thing does in the app, which is newer than the answer", () => {
    expect(resultFacts(found({}), world())).toMatchObject({ place: { name: "Customer Success" }, time: "8:51 AM" });
    expect(words(resultFacts(found({ kind: "task", nodeId: taskFile.id, path: taskFile.path, taskId: "CS-34", status: "todo" }), world({ taskOf: () => task() })))).toEqual(["gray: In progress"]);
    expect(words(resultFacts(found({ kind: "chat", nodeId: null, path: null, chatId: "c1" }), world(waitsOn(about(article)))))).toEqual(["amber: Waiting for you"]);
  });

  it("reads as the answer says it where the app doesn't know the thing", () => {
    expect(resultFacts(found({ nodeId: "unknown", path: "/Customer Success/Old/exports.md" }), world())).toMatchObject({ place: { name: "Customer Success", path: "Customer Success / Old" }, time: "Dec 3" });
    const task = resultFacts(found({ kind: "task", title: "Backfill", nodeId: "unknown", taskId: "CS-9", status: "done" }), world());
    expect([words(task), task.tip]).toEqual([["gray: Done"], "CS-9 Backfill"]);
    // A status this version doesn't know says nothing.
    expect(words(resultFacts(found({ kind: "task", nodeId: "unknown", status: "someday" }), world()))).toEqual([]);
    // A folder the reader can't open has no name here.
    expect(resultFacts(found({ nodeId: "unknown", path: null, teamId: "t-finance" }), world()).place).toBeUndefined();
  });

  it("knows nothing that waits until the chats are read", () => {
    expect(waitingThings(world({ ...waitsOn(about(article)), work: undefined })).size).toBe(0);
    expect(waitingThings(world({ ...waitsOn(about(article)), running: null })).size).toBe(0);
  });
});
