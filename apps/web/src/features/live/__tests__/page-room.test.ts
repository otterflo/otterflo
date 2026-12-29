import { updateYFragment, yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { createPageKit } from "@/features/files/editor/page/extensions";
import { FakeFiles, FakeLiveServer, type FakeIdentity } from "@/lib/live/fake-server";
import { LiveClient } from "@/lib/live/live-client";
import type { LiveAuthor } from "@/lib/live/protocol";
import { PageRoom, type PagePhase } from "../page-room";
import { contentOf, PageText } from "../page-text";

const NODE = "8c2e5a3c-1f2b-4c3d-9e8f-0a1b2c3d4e5f";
const TASK = "1d6f0a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const kit = createPageKit();
const text = new PageText(kit);

const BASE = ["# Spring launch brief", "Goals with __bold__ kept *as written*.", "*   loose item\n*   another", "## Timeline", "Dec 25: launch."].join("\n\n") + "\n";

const ALEX: LiveAuthor = { userId: "u_alex", name: "Alex Morgan", agent: null };
const AGENT: LiveAuthor = { userId: "u_jordan", name: "Jordan Carter", agent: { id: "claude-code", name: "Claude Code" } };

function identity(userId: string, name: string, canWrite = true): FakeIdentity {
  return { userId, name, workspaceId: "w_acme", canRead: () => true, canWrite: () => canWrite };
}

const IDENTITIES: Record<string, FakeIdentity> = {
  "token-alex": identity("u_alex", "Alex Morgan"),
  "token-sam": identity("u_sam", "Sam Taylor"),
  "token-dana": identity("u_dana", "Dana Brooks", false),
  "token-dana-writes": identity("u_dana", "Dana Brooks"),
};

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const each of cleanup.splice(0).reverse()) each();
});

function setup(options: { seedTimeoutMs?: number } = {}) {
  const files = new FakeFiles();
  files.create(NODE, "Brief.md", BASE, ALEX);
  files.create(TASK, "MKT-12 Draft launch emails.md", "---\nid: MKT-12\nstatus: todo\n---\n\nDraft the launch emails.\n", ALEX);
  const server = new FakeLiveServer({ authenticate: (token) => IDENTITIES[token] ?? null, files, seedTimeoutMs: options.seedTimeoutMs });
  cleanup.push(() => server.dispose());

  const join = (token: string, tab: string, roomOptions: { node?: string; body?: "whole" | "description"; slowLoad?: number; onLeftover?: (text: string, baseVersion: number) => void; flushDelay?: number; flushAtLatest?: number } = {}) => {
    const client = new LiveClient({
      tokens: { getToken: async () => ({ token, storageUrl: "http://storage.test", expiresAt: Infinity, refreshAt: Infinity }), invalidate: () => {} },
      tab,
      createSocket: server.createSocket,
      backoff: { initialMs: 5, maxMs: 10 },
    });
    client.start();
    const node = roomOptions.node ?? NODE;
    const room = new PageRoom({
      client,
      node,
      body: roomOptions.body ?? "whole",
      text,
      loadText: async (version) => {
        if (roomOptions.slowLoad) await new Promise((resolve) => setTimeout(resolve, roomOptions.slowLoad));
        const found = files.text(node, version);
        if (found === null) throw new Error(`no version ${version}`);
        return found;
      },
      latestVersion: () => files.latest(node)?.version ?? null,
      onLeftover: roomOptions.onLeftover,
      flushDelayMs: roomOptions.flushDelay ?? 15,
      flushAtLatestMs: roomOptions.flushAtLatest,
      syncBatchMs: 2,
      writerSettleMs: 40,
      seedBudgetMs: roomOptions.slowLoad ? roomOptions.slowLoad / 2 : 5_000,
    });
    cleanup.push(() => {
      room.dispose();
      client.stop();
    });
    return { client, room };
  };
  return { files, server, join };
}

async function until(check: () => boolean, what: string, timeoutMs = 2_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 3));
  }
}

const phase = (room: PageRoom): PagePhase => room.getSnapshot().phase;

/** The page's whole text as the room would save it against version 1's text. */
function textOf(room: PageRoom, baseText = BASE): string {
  return text.fileText(room.pageDoc(), baseText, room.body);
}

/** Types into the page: the document becomes this content, as an editor's edit would make it. */
function type(room: PageRoom, content: string): void {
  const target = text.docOf(content);
  room.doc.transact(() => updateYFragment(room.doc, room.fragment, target, { mapping: new Map(), isOMark: new Map() }), "typing");
}

describe("page rooms over the fake server", () => {
  it("hands over what no version has yet when the page is deleted, and not when it is only left", async () => {
    for (const gone of [true, false]) {
      const { join } = setup();
      const left: string[] = [];
      const { room } = join("token-alex", "tab-alex-0009", { onLeftover: (words) => left.push(words) });
      await until(() => phase(room) === "ready", "ready");
      type(room, "Half a sentence");
      await until(() => room.getSnapshot().unsaved, "words no version has");
      room.dispose({ gone });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(left.length > 0 && left[0]!.includes("Half a sentence")).toBe(gone);
    }
  });

  it("seeds once, and two tabs converge on each other's edits", async () => {
    const { files, server, join } = setup();
    const alex = join("token-alex", "tab-alex-0001");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const sam = join("token-sam", "tab-sam-00001");
    await until(() => phase(sam.room) === "ready", "Sam's room");

    // One seed, from the first joiner, and nobody saved anything for it.
    expect(server.sent.filter((each) => each.message.t === "room" && each.message.role === "seed")).toHaveLength(1);
    expect(alex.room.getSnapshot().generation).toBe(sam.room.getSnapshot().generation);
    expect(textOf(alex.room)).toBe(BASE);
    expect(textOf(sam.room)).toBe(BASE);

    type(sam.room, BASE.replace("Dec 25: launch.", "Dec 25: launch, with the waitlist email."));
    type(alex.room, BASE.replace("# Spring launch brief", "# Spring launch brief, final"));
    await until(() => textOf(alex.room) === textOf(sam.room) && textOf(alex.room).includes("waitlist") && textOf(sam.room).includes("final"), "both edits on both pages");
    expect(files.versions(NODE).length).toBeGreaterThanOrEqual(1);
  });

  it("saves through the writer, keeping untouched bytes, crediting who edited, and nothing when unchanged", async () => {
    const { files, server, join } = setup();
    const alex = join("token-alex", "tab-alex-0002");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const sam = join("token-sam", "tab-sam-00002");
    await until(() => phase(sam.room) === "ready", "Sam's room");
    expect(alex.room.getSnapshot().writer).toBe(true);

    // Seeding and syncing alone save nothing: the text is the room's version's.
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(files.versions(NODE)).toHaveLength(1);

    // Sam types; Alex's tab (the writer) saves it, as Sam's version.
    type(sam.room, BASE.replace("Dec 25: launch.", "Dec 26: launch."));
    await until(() => files.versions(NODE).length === 2, "a save");
    const saved = files.latest(NODE)!;
    expect(saved.text).toBe(BASE.replace("Dec 25: launch.", "Dec 26: launch."));
    expect(saved.text).toContain("Goals with __bold__ kept *as written*.");
    expect(saved.text).toContain("*   loose item\n*   another");
    expect(saved.createdBy.userId).toBe("u_sam");
    expect(saved.editors.map((each) => each.userId)).toEqual(["u_sam"]);
    await until(() => sam.room.getSnapshot().version === 2 && alex.room.getSnapshot().version === 2, "everyone on version 2");
    expect(server.room(NODE)!.version).toBe(2);

    // The writer that hasn't typed saves again only when something changed.
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(files.versions(NODE)).toHaveLength(2);
  });

  it("saves somebody who writes on without a pause", async () => {
    const { files, join } = setup();
    const { room } = join("token-alex", "tab-alex-0010", { flushDelay: 60, flushAtLatest: 150 });
    await until(() => phase(room) === "ready", "Alex's room");
    let written = "";
    for (let word = 0; word < 40; word++) {
      written += ` word${word}`;
      type(room, BASE.replace("Dec 25: launch.", `Dec 25: launch.${written}`));
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const during = files.versions(NODE).length - 1;
    expect(during).toBeGreaterThanOrEqual(1);
    expect(during).toBeLessThanOrEqual(4);
    await until(() => files.latest(NODE)!.text.includes("word39"), "the last words saved");
  });

  it("keeps what somebody writes in the paragraph an agent changes", async () => {
    const { files, join } = setup();
    const alex = join("token-alex", "tab-alex-0011", { flushDelay: 400 });
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const sam = join("token-sam", "tab-sam-00011");
    await until(() => phase(sam.room) === "ready", "Sam's room");
    type(sam.room, BASE.replace("Dec 25: launch.", "Dec 25: launch. We tell Dana first, on Monday"));
    await until(() => textOf(alex.room).includes("on Monday"), "Sam's words at the writer");
    files.write(NODE, BASE.replace("Dec 25: launch.", "Dec 26: launch, checked."), AGENT);
    const expected = "Dec 26: launch, checked. We tell Dana first, on Monday";
    await until(() => textOf(sam.room).includes(expected) && textOf(alex.room).includes(expected), "both on both pages");
    await until(() => files.latest(NODE)!.text.includes(expected), "a save with both");
  });

  it("merges an outside version into the live page, keeping the room's unsaved edits", async () => {
    const { files, server, join } = setup();
    const alex = join("token-alex", "tab-alex-0003");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const sam = join("token-sam", "tab-sam-00003");
    await until(() => phase(sam.room) === "ready", "Sam's room");

    // An agent writes the file while Sam's edit is in the room.
    type(sam.room, BASE.replace("# Spring launch brief", "# Spring launch brief, by Sam"));
    const theirs = BASE.replace("Dec 25: launch.", "Dec 25: launch, from Claude Code.");
    await until(() => textOf(alex.room).includes("by Sam"), "Sam's edit at the writer");
    const outsideVersion = files.write(NODE, theirs, AGENT);
    await until(() => textOf(sam.room).includes("from Claude Code") && textOf(alex.room).includes("from Claude Code"), "the merge on both pages");
    await until(() => files.latest(NODE)!.text.includes("by Sam") && files.latest(NODE)!.text.includes("from Claude Code"), "a save with both");
    // The agent's version stayed the agent's; the save on top is Sam's.
    expect(files.versions(NODE).find((each) => each.version === outsideVersion)!.createdBy.agent?.name).toBe("Claude Code");
    expect(files.latest(NODE)!.createdBy.userId).toBe("u_sam");
    expect(server.room(NODE)!.version).toBe(files.latest(NODE)!.version);
    expect(sam.room.getSnapshot().outside?.by.agent?.name).toBe("Claude Code");
  });

  it("merges an outside version that only touched a task's front matter without touching its description", async () => {
    const { files, join } = setup();
    const alex = join("token-alex", "tab-alex-0004", { node: TASK, body: "description" });
    await until(() => phase(alex.room) === "ready", "the task's room");
    expect(textOf(alex.room, files.latest(TASK)!.text)).toBe(files.latest(TASK)!.text);
    expect(contentOf(files.latest(TASK)!.text, "description")).toBe("Draft the launch emails.");

    type(alex.room, "Draft the launch emails, all three.");
    await until(() => files.latest(TASK)!.text.includes("all three"), "the description saved");
    expect(files.latest(TASK)!.text).toBe("---\nid: MKT-12\nstatus: todo\n---\n\nDraft the launch emails, all three.\n");

    // A property change through the tasks API: a new version that only changes the front matter.
    const property = files.latest(TASK)!.text.replace("status: todo", "status: doing");
    files.write(TASK, property, ALEX);
    type(alex.room, "Draft the launch emails, all three, today.");
    await until(() => files.latest(TASK)!.text.includes("today") && files.latest(TASK)!.text.includes("status: doing"), "both kept");
    expect(files.latest(TASK)!.text).toBe("---\nid: MKT-12\nstatus: doing\n---\n\nDraft the launch emails, all three, today.\n");
  });

  it("keeps a read-only person's edits out of the page", async () => {
    const { server, join } = setup();
    const alex = join("token-alex", "tab-alex-0005");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const dana = join("token-dana", "tab-dana-0005");
    await until(() => phase(dana.room) === "ready", "Dana's room");
    expect(dana.room.getSnapshot().readOnly).toBe(true);
    expect(dana.room.getSnapshot().writer).toBe(false);

    type(dana.room, BASE.replace("Dec 25", "Dec 31"));
    type(alex.room, BASE.replace("# Spring launch brief", "# Brief"));
    await until(() => textOf(dana.room).includes("# Brief"), "Alex's edit at Dana's");
    await new Promise((resolve) => setTimeout(resolve, 40));
    const onServer = text.fileText(yXmlFragmentToProseMirrorRootNode(server.roomDoc(NODE)!.getXmlFragment("page"), kit.schema), BASE, "whole");
    expect(onServer).toContain("# Brief");
    expect(onServer).not.toContain("Dec 31");
    expect(textOf(alex.room)).not.toContain("Dec 31");
  });

  it("syncs edits made offline when it reconnects to the same generation", async () => {
    const { server, join } = setup();
    const alex = join("token-alex", "tab-alex-0006");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const sam = join("token-sam", "tab-sam-00006");
    await until(() => phase(sam.room) === "ready", "Sam's room");

    const samSession = sam.client.session!;
    server.closeSession(samSession, 1001, "restarting");
    await until(() => phase(sam.room) === "offline", "Sam offline");
    expect(sam.room.holdsUnsent()).toBe(false);
    type(sam.room, BASE.replace("Dec 25: launch.", "Dec 25: launch, typed offline."));
    // Closing the page now would lose them.
    expect(sam.room.holdsUnsent()).toBe(true);
    await until(() => phase(sam.room) === "ready", "Sam back");
    // The same tab came back as the same session.
    expect(sam.client.session).toBe(samSession);
    await until(() => textOf(alex.room).includes("typed offline"), "the offline edit at Alex's");
    // The first exchange after coming back can bring it to Alex just before Sam's tab sends it on its own.
    await until(() => !sam.room.holdsUnsent(), "Sam's edit sent");
    expect(sam.room.getSnapshot().draft).toBeNull();
  });

  it("joins fresh after a wrong generation and keeps edits that never reached the room as a draft", async () => {
    const { files, server, join } = setup();
    const alex = join("token-alex", "tab-alex-0007");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const firstGeneration = alex.room.getSnapshot().generation;
    const firstKey = alex.room.getSnapshot().docKey;

    server.closeSession(alex.client.session!, 1001, "restarting");
    await until(() => phase(alex.room) === "offline", "Alex offline");
    // While Alex is away, the room's document goes (its snapshot was swept) …
    server.forgetRoom(NODE);
    // … and Alex keeps typing.
    type(alex.room, BASE.replace("Goals with", "Goals, typed offline, with"));
    await until(() => alex.room.getSnapshot().docKey !== firstKey && phase(alex.room) === "ready", "a fresh document");
    expect(alex.room.getSnapshot().generation).not.toBe(firstGeneration);
    await until(() => alex.room.getSnapshot().draft !== null, "the draft");
    expect(alex.room.getSnapshot().draft!.text).toContain("typed offline");
    expect(textOf(alex.room)).toBe(BASE);

    // "Keep mine" puts it in the live page as Alex's edit, and the room saves it.
    alex.room.keepDraft();
    expect(alex.room.getSnapshot().draft).toBeNull();
    await until(() => files.latest(NODE)!.text.includes("typed offline"), "the kept text saved");
    expect(files.latest(NODE)!.createdBy.userId).toBe("u_alex");
  });

  it("drops the draft on Show theirs, and has none when nothing was typed offline", async () => {
    const { server, join } = setup();
    const alex = join("token-alex", "tab-alex-0008");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const firstKey = alex.room.getSnapshot().docKey;
    server.closeSession(alex.client.session!, 1001, "restarting");
    await until(() => phase(alex.room) === "offline", "Alex offline");
    server.forgetRoom(NODE);
    await until(() => alex.room.getSnapshot().docKey !== firstKey && phase(alex.room) === "ready", "a fresh document");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(alex.room.getSnapshot().draft).toBeNull();
    alex.room.dropDraft();
    expect(alex.room.getSnapshot().draft).toBeNull();
  });

  it("gives the seed to the next joiner when the first one is too slow, and the page isn't doubled", async () => {
    const { server, join } = setup({ seedTimeoutMs: 60 });
    const slow = join("token-alex", "tab-alex-0009", { slowLoad: 200 });
    await until(() => phase(slow.room) === "seeding", "the slow seeder");
    const sam = join("token-sam", "tab-sam-00009");
    await until(() => phase(sam.room) === "ready", "Sam seeded instead", 3_000);
    await until(() => phase(slow.room) === "ready", "the slow tab synced", 3_000);
    expect(textOf(sam.room)).toBe(BASE);
    expect(textOf(slow.room)).toBe(BASE);
    expect(server.sent.filter((each) => each.message.t === "room" && each.message.role === "seed").length).toBe(2);
  });

  it("goes back to versions when the room is refused", async () => {
    const { files, join } = setup();
    files.create("2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091", "signups.csv", "a,b\n", ALEX);
    const alex = join("token-alex", "tab-alex-0010", { node: "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091" });
    await until(() => phase(alex.room) === "closed", "a refused room");
    expect(alex.room.getSnapshot().closedBy).toBe("not_page");
  });
});

describe("page rooms with the server's later rules", () => {
  it("lets a read-only first joiner wait until someone who can write seeds the page", async () => {
    const { server, join } = setup();
    const dana = join("token-dana", "tab-dana-0011");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(phase(dana.room)).toBe("waiting");
    expect(server.sent.filter((each) => each.message.t === "room" && each.message.role === "seed")).toHaveLength(0);
    const alex = join("token-alex", "tab-alex-0011");
    await until(() => phase(alex.room) === "ready" && phase(dana.room) === "ready", "both ready after Alex seeds");
    expect(textOf(dana.room)).toBe(BASE);
  });

  it("joins again when the server is busy (`unavailable`)", async () => {
    const { server, join } = setup();
    server.failNext("join");
    const alex = join("token-alex", "tab-alex-0012");
    await until(() => server.sent.some((each) => each.message.t === "error" && each.message.code === "unavailable"), "the busy answer");
    expect(phase(alex.room)).toBe("joining");
    await until(() => phase(alex.room) === "ready", "the second join", 4_000);
  });

  it("saves again when the server is busy (`unavailable`)", async () => {
    const { files, server, join } = setup();
    const alex = join("token-alex", "tab-alex-0013");
    await until(() => phase(alex.room) === "ready" && alex.room.getSnapshot().writer, "Alex writing");
    server.failNext("flush");
    type(alex.room, BASE.replace("Dec 25: launch.", "Dec 27: launch."));
    await until(() => files.latest(NODE)!.text.includes("Dec 27"), "the retried save", 4_000);
    expect(alex.room.getSnapshot().version).toBe(2);
  });

  it("stays live when `room` comes again with new write access, and takes the writer's version", async () => {
    const { server, join } = setup();
    const alex = join("token-alex", "tab-alex-0014");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const dana = join("token-dana", "tab-dana-0014");
    await until(() => phase(dana.room) === "ready", "Dana's room");
    expect(dana.room.getSnapshot().readOnly).toBe(true);
    const phases: string[] = [];
    dana.room.subscribe(() => phases.push(phase(dana.room)));

    dana.client.send({ t: "token", token: "token-dana-writes" });
    await until(() => dana.room.getSnapshot().readOnly === false, "Dana can write");
    expect(phases.every((each) => each === "ready")).toBe(true);
    type(dana.room, BASE.replace("# Spring launch brief", "# Spring launch brief, by Dana"));
    await until(() => textOf(alex.room).includes("by Dana"), "Dana's edit at Alex's");

    const writers = server.sent.filter((each) => each.message.t === "writer");
    for (const each of writers) expect(each.message).toHaveProperty("version");
  });

  it("joins a presence room, which has no generation", async () => {
    const { files, server, join } = setup();
    const alex = join("token-alex", "tab-alex-0015");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const { PresenceRoom } = await import("@/lib/live/presence-room");
    files.create("2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091", "Social posts", "", ALEX);
    const presence = new PresenceRoom(alex.client, "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091");
    cleanup.push(() => presence.destroy());
    await until(() => presence.status === "joined", "the presence room");
    const room = server.sent.find((each) => each.message.t === "room" && each.message.kind === "presence")!.message;
    expect(room).toMatchObject({ generation: null });
  });
});

describe("awareness in a page room", () => {
  it("shows each person to the others, under the session the server gave them", async () => {
    const { join } = setup();
    const alex = join("token-alex", "tab-alex-0016");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const sam = join("token-sam", "tab-sam-00016");
    await until(() => phase(sam.room) === "ready", "Sam's room");
    alex.room.setUser({ userId: "u_alex", name: "Alex Morgan", color: "#86198F", session: alex.client.session });
    sam.room.setUser({ userId: "u_sam", name: "Sam Taylor", color: "#2563EB", session: sam.client.session });
    await until(() => alex.room.getPeople().some((each) => each.userId === "u_sam") && sam.room.getPeople().some((each) => each.userId === "u_alex"), "each other");
    expect(sam.room.getPeople().find((each) => each.userId === "u_alex")).toMatchObject({ name: "Alex Morgan", color: "#86198F", session: alex.client.session });
  });

  it("is dropped by the server when it names another session", async () => {
    const { join } = setup();
    const alex = join("token-alex", "tab-alex-0017");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const sam = join("token-sam", "tab-sam-00017");
    await until(() => phase(sam.room) === "ready", "Sam's room");
    sam.room.setUser({ userId: "u_sam", name: "Sam Taylor", color: "#2563EB", session: sam.client.session });
    alex.room.setUser({ userId: "u_alex", name: "Alex Morgan", color: "#86198F", session: "s_someone_else" });
    await until(() => alex.room.getPeople().some((each) => each.userId === "u_sam"), "Sam at Alex's");
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(sam.room.getPeople().some((each) => each.userId === "u_alex")).toBe(false);
  });
});

/** A caret in a block of the page, as a Yjs relative position (what an editor's caret keeps). */
function caretIn(room: PageRoom, block: number, offset: number): Y.RelativePosition {
  const element = room.fragment.get(block) as Y.XmlElement;
  const content = element.get(0);
  return content instanceof Y.XmlText ? Y.createRelativePositionFromTypeIndex(content, offset) : Y.createRelativePositionFromTypeIndex(element, 0);
}

/** Types at a caret, as an editor does: into the text where the caret is, nowhere else. */
function typeAt(room: PageRoom, caret: Y.RelativePosition, typed: string): void {
  const at = Y.createAbsolutePositionFromRelativePosition(caret, room.doc);
  if (!at) throw new Error("The caret's line is gone");
  room.doc.transact(() => {
    if (at.type instanceof Y.XmlText) {
      at.type.insert(at.index, typed);
      return;
    }
    // An empty line: its text starts with what's typed.
    const line = at.type as Y.XmlElement;
    line.insert(0, [new Y.XmlText(typed)]);
  }, "typing");
}

/** Which block of the page a caret is in now, or -1 when its line went. */
function blockOf(room: PageRoom, caret: Y.RelativePosition): number {
  const at = Y.createAbsolutePositionFromRelativePosition(caret, room.doc);
  if (!at) return -1;
  let type: Y.AbstractType<unknown> | null = at.type;
  while (type && type.parent !== room.fragment) type = type.parent as Y.AbstractType<unknown> | null;
  if (!type || type._item?.deleted) return -1;
  return room.fragment.toArray().indexOf(type as Y.XmlElement);
}

describe("people typing in different places while an outside version merges in", () => {
  const PAGE = ["# Notes", "First line.", "Second line."].join("\n\n") + "\n";

  it("keeps a caret on an empty line on that line, and both people's typing where they typed", async () => {
    const { files, join } = setup();
    files.write(NODE, PAGE, ALEX);
    const alex = join("token-alex", "tab-alex-0101");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const sam = join("token-sam", "tab-sam-00101");
    await until(() => phase(sam.room) === "ready", "Sam's room");
    // Sam presses Enter after the second line and waits on the new, empty line 3.
    sam.room.doc.transact(() => sam.room.fragment.insert(3, [new Y.XmlElement("paragraph")]), "typing");
    await until(() => alex.room.fragment.length === 4, "Sam's new line at Alex's");
    const samCaret = caretIn(sam.room, 3, 0);
    const alexCaret = caretIn(alex.room, 1, "First line.".length);
    typeAt(alex.room, alexCaret, " Alex wa");
    await until(() => textOf(sam.room, PAGE).includes("Alex wa"), "Alex's typing at Sam's");
    // An agent renames the heading meanwhile: the writer merges it into the live page.
    files.write(NODE, PAGE.replace("# Notes", "# Notes from Claude Code"), AGENT);
    await until(() => textOf(alex.room, PAGE).includes("from Claude Code") && textOf(sam.room, PAGE).includes("from Claude Code"), "the merge on both pages");
    // Nobody's caret moved: Sam is still on line 3, Alex on line 1.
    expect(blockOf(sam.room, samCaret)).toBe(3);
    expect(blockOf(alex.room, alexCaret)).toBe(1);
    typeAt(alex.room, alexCaret, "s here.");
    typeAt(sam.room, samCaret, "Sam too.");
    const expected = ["# Notes from Claude Code", "First line. Alex was here.", "Second line.", "Sam too."].join("\n\n") + "\n";
    await until(() => textOf(alex.room, PAGE) === expected && textOf(sam.room, PAGE) === expected, "both people's typing on both pages");
  });

  it("keeps a caret in a line the outside version changed, when it also added a line above it", async () => {
    const { files, join } = setup();
    files.write(NODE, PAGE, ALEX);
    const alex = join("token-alex", "tab-alex-0102");
    await until(() => phase(alex.room) === "ready", "Alex's room");
    const sam = join("token-sam", "tab-sam-00102");
    await until(() => phase(sam.room) === "ready", "Sam's room");
    const samCaret = caretIn(sam.room, 1, "First".length);
    const alexCaret = caretIn(alex.room, 2, "Second line.".length);
    typeAt(alex.room, alexCaret, " Alex was here.");
    await until(() => textOf(sam.room, PAGE).includes("Alex was here"), "Alex's typing at Sam's");
    // The agent adds a line above the first line and rewords the first line.
    files.write(NODE, ["# Notes", "An intro from Claude Code.", "First line, reworded.", "Second line."].join("\n\n") + "\n", AGENT);
    await until(() => textOf(sam.room, PAGE).includes("reworded") && textOf(alex.room, PAGE).includes("reworded"), "the merge on both pages");
    // Sam's caret stays in the first line (now the reworded one, below the intro); Alex's in the second.
    expect(blockOf(sam.room, samCaret)).toBe(2);
    expect(blockOf(alex.room, alexCaret)).toBe(3);
    typeAt(sam.room, samCaret, " (Sam)");
    const expected = ["# Notes", "An intro from Claude Code.", "First (Sam) line, reworded.", "Second line. Alex was here."].join("\n\n") + "\n";
    await until(() => textOf(alex.room, PAGE) === expected && textOf(sam.room, PAGE) === expected, "Sam's typing in the reworded line on both pages");
  });
});
