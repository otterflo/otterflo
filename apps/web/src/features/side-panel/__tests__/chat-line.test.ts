import { describe, expect, it } from "vitest";
import type { ChatAbout, ChatWork } from "@/features/chats/chat-work";
import type { ChatWithFocus } from "@/features/chats/focus-api";
import { emptyTree, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { aboutShown, chatLine, chatStands, chatTeamId, type ChatRun, type ChatStands } from "../chat-line";

/* A chat's row in a side panel: whom it waits for, whether an agent is at work, and its second line. */

const BLAKE = "u-blake";
const RILEY = "u-riley";

const chat = (extra: Partial<ChatWithFocus> & { lead?: unknown } = {}): ChatWithFocus => ({
  id: "c1",
  workspaceId: "ws",
  title: "Exports email",
  createdBy: BLAKE,
  access: "owner",
  memberCount: 0,
  activeRun: null,
  createdAt: "2026-12-26T09:00:00Z",
  updatedAt: "2026-12-26T09:00:00Z",
  ...extra,
});

const run = (extra: Partial<ChatRun> = {}): ChatRun => ({ target: { chatId: "c1" }, status: "running", waiting: null, startedBy: { userId: BLAKE, name: "Blake Parker" }, ...extra });

const about = (extra: Partial<ChatAbout> = {}): ChatAbout => ({ kind: "repo", name: "acme-app", path: "/Development/acme-app", nodeId: "n-repo", teamId: "t-dev", mountId: "m1", branch: "exports", ...extra });

const work = (extra: Partial<ChatWork> = {}): ChatWork => ({ chatId: "c1", about: about(), changes: null, pullRequest: null, ...extra });

const STILL: ChatStands = { working: false, queued: false, waitsFor: null, lead: null };
const line = (facts: ChatWork | null | undefined, stands: Partial<ChatStands> = {}, options: { said?: boolean } = {}, of: ChatWithFocus = chat()) =>
  chatLine(of, facts, { ...STILL, ...stands }, { readerId: BLAKE, ...options });
const tags = (facts: ChatWork | null | undefined, stands: Partial<ChatStands> = {}) => line(facts, stands)?.tags.map((tag) => `${tag.tone}: ${tag.text}`);

describe("whom a chat waits for", () => {
  const waitingRun = { id: "r1", status: "waiting_approval" } as const;

  it("waits for the reader when a run of the chat has a card they can answer", () => {
    const card = run({ status: "waiting_approval", waiting: { kind: "approval", label: "Send the email" } });
    expect(chatStands(chat({ activeRun: waitingRun }), [card], BLAKE).waitsFor).toBe("you");
    // Where a run goes is theirs to say too.
    expect(chatStands(chat(), [run({ status: "queued", waiting: { kind: "place", label: "Pick a computer" } })], BLAKE)).toEqual({ ...STILL, waitsFor: "you" });
  });

  it("never says so for a run that waits for someone else, whose name it gives", () => {
    const rileys = run({ status: "waiting_approval", startedBy: { userId: RILEY, name: "Riley Moore" } });
    expect(chatStands(chat({ activeRun: waitingRun }), [rileys], BLAKE)).toEqual({ ...STILL, waitsFor: { name: "Riley" } });
  });

  it("says nothing while nobody knows whose it is", () => {
    // The list of runs isn't read yet, or it doesn't have this one.
    expect(chatStands(chat({ activeRun: waitingRun }), null, BLAKE)).toEqual(STILL);
    expect(chatStands(chat({ activeRun: waitingRun }), [run({ target: { chatId: "c2" } })], BLAKE)).toEqual(STILL);
    // Theirs, and answered a moment ago.
    expect(chatStands(chat({ activeRun: waitingRun }), [run({ status: "waiting_approval" })], BLAKE)).toEqual(STILL);
  });

  it("counts the cards of the agents a lead started", () => {
    const lead = { plan: null, going: 2, total: 5, needsYou: 1 };
    expect(chatStands(chat({ lead }), [], BLAKE).waitsFor).toBe("you");
    expect(chatStands(chat({ lead }), null, BLAKE).waitsFor).toBe("you");
  });
});

describe("whether an agent is at work", () => {
  it("goes by the list of runs, which is newer than the list of chats", () => {
    expect(chatStands(chat(), [run()], BLAKE).working).toBe(true);
    expect(chatStands(chat({ activeRun: { id: "r1", status: "queued" } }), [run()], BLAKE)).toEqual({ ...STILL, working: true });
  });

  it("goes by the chat itself where the list doesn't have its run", () => {
    expect(chatStands(chat({ activeRun: { id: "r1", status: "running" } }), null, BLAKE).working).toBe(true);
    expect(chatStands(chat({ activeRun: { id: "r1", status: "running" } }), [], BLAKE).working).toBe(true);
  });

  it("doesn't call a run at work that waits for its turn", () => {
    expect(chatStands(chat({ activeRun: { id: "r1", status: "queued" } }), null, BLAKE)).toEqual({ ...STILL, queued: true });
  });
});

describe("a lead that stays", () => {
  const lead = { plan: "/Private/plans/x.md", going: 2, total: 5, needsYou: 0 };

  it("says how it stands while it isn't at work itself", () => {
    expect(chatStands(chat({ lead }), [], BLAKE).lead).toEqual({ kind: "waiting", going: 2, total: 5 });
    expect(chatStands(chat({ lead, activeRun: { id: "r1", status: "running" } }), [run({ status: "waiting_helpers" })], BLAKE).lead).toEqual({ kind: "waiting", going: 2, total: 5 });
    expect(chatStands(chat({ lead: { ...lead, going: 0 } }), [], BLAKE).lead).toEqual({ kind: "idle" });
    expect(chatStands(chat({ lead }), [run()], BLAKE)).toEqual({ ...STILL, working: true });
  });

  it("has that in place of what changed, never as if it waited for the reader", () => {
    const changed = work({ changes: { added: 64, removed: 21, files: 3 } });
    expect(tags(changed, { lead: { kind: "waiting", going: 2, total: 5 } })).toEqual(["gray: Waiting on 2 of 5"]);
    expect(tags(changed, { lead: { kind: "idle" } })).toEqual(["gray: Idle"]);
  });
});

describe("a chat's second line", () => {
  it("says what the chat is about and what changed, the most useful fact first", () => {
    expect(line(work())).toEqual({ about: about(), said: null, tags: [] });
    const changes = { added: 64, removed: 21, files: 3 };
    expect(tags(work({ changes }))).toEqual(["green: +64", "red: −21"]);
    const merged = { number: 12, title: "Exports", state: "merged", draft: false, url: "https://acme.example/12" } as const;
    expect(tags(work({ changes, pullRequest: merged }))).toEqual(["green: Merged"]);
    expect(tags(work({ changes, pullRequest: { ...merged, state: "open" } }))).toEqual(["green: +64", "red: −21"]);
    expect(tags(work({ changes, pullRequest: merged }), { waitsFor: "you" })).toEqual(["amber: Waiting for you"]);
    expect(tags(work({ changes }), { waitsFor: { name: "Riley" } })).toEqual(["gray: Waiting for Riley"]);
  });

  it("says long counts short, and nothing for a chat that changed nothing", () => {
    expect(tags(work({ changes: { added: 12_345, removed: 0, files: 9 } }))).toEqual(["green: +12K"]);
    expect(tags(work({ changes: { added: 0, removed: 0, files: 0 } }))).toEqual([]);
    expect(tags(work({ changes: { added: null, removed: null, files: 1 } }))).toEqual(["blue: Changed"]);
  });

  it("is not there when there is nothing to say, and undecided while nobody knows", () => {
    expect(line(null)).toBeNull();
    expect(line(work({ about: null }))).toBeNull();
    expect(line(undefined)).toBeUndefined();
    // What waits is known from the runs.
    expect(line(undefined, { waitsFor: "you" })).toMatchObject({ about: null, tags: [{ text: "Waiting for you" }] });
    expect(line(null, { waitsFor: "you" })).toMatchObject({ about: null, tags: [{ text: "Waiting for you" }] });
  });

  describe("in a chat with other people", () => {
    const shared = chat({ memberCount: 1 });
    const last = { authorId: RILEY, authorName: "Riley Moore", text: "Could they move up too?", at: "2026-12-26T14:49:00Z" };
    const facts = work({ changes: { added: 1, removed: 1, files: 1 }, lastMessage: last });

    it("says what someone else wrote last where the list asks for it", () => {
      expect(line(facts, {}, { said: true }, shared)).toEqual({ about: null, said: last, tags: [] });
      expect(line(facts, {}, { said: true }, chat({ access: "reply" }))).toMatchObject({ said: last });
      // Someone whose account is gone is still someone else.
      expect(line(work({ lastMessage: { ...last, authorId: null } }), {}, { said: true }, shared)).toMatchObject({ said: { authorName: "Riley Moore" } });
      expect(line(facts, {}, {}, shared)).toMatchObject({ about: about(), said: null });
    });

    it("still says that it waits for the reader", () => {
      expect(line(facts, { waitsFor: "you" }, { said: true }, shared)).toMatchObject({ said: last, tags: [{ text: "Waiting for you" }] });
    });

    it("goes back to what it is about when the reader wrote last, or nobody else is in it", () => {
      expect(line(work({ lastMessage: { ...last, authorId: BLAKE } }), {}, { said: true }, shared)).toMatchObject({ about: about(), said: null });
      expect(line(work({ lastMessage: null }), {}, { said: true }, shared)).toMatchObject({ said: null });
      expect(line(facts, {}, { said: true }, chat())).toMatchObject({ about: about(), said: null });
    });

    it("has a line for a chat of which only that is known", () => {
      expect(line({ chatId: "c1", about: null, changes: null, pullRequest: null, lastMessage: last }, {}, { said: true }, shared)).toMatchObject({ said: last });
    });
  });
});

describe("the team folder of a chat", () => {
  const focus = { kind: "team", id: "root-mkt", name: "Marketing", path: "/Marketing", teamId: "t-mkt" } as const;

  it("is that of what it is about, else the one it works in, else none", () => {
    expect(chatTeamId(chat({ focus }), work())).toBe("t-dev");
    expect(chatTeamId(chat({ focus }), undefined)).toBe("t-mkt");
    expect(chatTeamId(chat({ focus: null }), null)).toBeNull();
    expect(chatTeamId(chat(), work({ about: about({ kind: "file", teamId: null }) }))).toBeNull();
  });
});

describe("the name of what a chat is about", () => {
  const node = (id: string, parentId: string | null, name: string, path: string, kind: "file" | "folder" = "file") => ({ id, parentId, name, path, kind, rootId: "root", updatedAt: "2026-12-26T09:00:00Z" }) as unknown as TreeNode;
  const nodes = [
    node("root", null, "Marketing", "/Marketing", "folder"),
    node("d", "root", "Faster list post", "/Marketing/Faster list post", "folder"),
    node("d-json", "d", "design.json", "/Marketing/Faster list post/design.json"),
    node("d-html", "d", "post.html", "/Marketing/Faster list post/post.html"),
    node("p", "root", "Spring launch", "/Marketing/Spring launch", "folder"),
    node("p-md", "p", "project.md", "/Marketing/Spring launch/project.md"),
    node("f", "root", "exports-email.md", "/Marketing/exports-email.md"),
  ];
  const children = new Map<string | null, Set<string>>();
  for (const each of nodes) children.set(each.parentId, new Set([...(children.get(each.parentId) ?? []), each.id]));
  const tree = { ...emptyTree, loaded: true, nodes: new Map(nodes.map((each) => [each.id, each])), children } as unknown as TreeState;
  const file = (nodeId: string | null, name: string, path: string) => aboutShown(about({ kind: "file", nodeId, name, path, mountId: null }), tree);

  it("is the design for a file in it, and the project for its file", () => {
    expect(file("d-html", "post.html", "/Marketing/Faster list post/post.html")).toEqual({ name: "Faster list post", nodeId: "d", role: "design" });
    expect(file("p-md", "project.md", "/Marketing/Spring launch/project.md")).toEqual({ name: "Spring launch", nodeId: "p", role: "projectFolder" });
  });

  it("is a file's own name, ending included, found by its path where the server knows no node yet", () => {
    expect(file(null, "exports-email.md", "/Marketing/exports-email.md")).toEqual({ name: "exports-email.md", nodeId: "f", role: "page" });
  });

  it("stays what the server said for a repo, a team folder and what the tree doesn't have", () => {
    expect(aboutShown(about(), tree)).toEqual({ name: "acme-app", nodeId: "n-repo", role: "repo" });
    expect(aboutShown(about({ kind: "team", name: "Marketing", nodeId: "root" }), tree)).toEqual({ name: "Marketing", nodeId: "root", role: "team" });
    expect(file("gone", "old.csv", "/Marketing/old.csv")).toEqual({ name: "old.csv", nodeId: "gone", role: "file" });
    expect(aboutShown(about({ kind: "project", name: "Q4", path: "/Sales/Q4", nodeId: "gone" }), tree)).toEqual({ name: "Q4", nodeId: "gone", role: "projectFolder" });
  });
});
