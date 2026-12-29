import { describe, expect, it } from "vitest";
import type { StorageNode } from "@/lib/storage/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { broughtFile, firstDay, inFirstDays, startedChat, type FirstDayFacts } from "../first-day-rules";
import { fixtureState } from "../fixtures";

const BLAKE = { userId: "u-blake", name: "Blake Parker", agent: null };
const SAM = { userId: "u-sam", name: "Sam Taylor", agent: null };
const OTTERFLO = { ...BLAKE, agent: { id: "otterflo", name: "Otterflo" } };

const DAY = 24 * 60 * 60 * 1000;
const FINISHED = "2026-12-28T09:10:00.000Z";
const at = (minutes: number) => new Date(Date.parse(FINISHED) + minutes * 60_000).toISOString();
const SETUP = fixtureState({
  step: "finished",
  createdAt: at(-10),
  finishedAt: FINISHED,
  knowledge: { status: "running", runId: "run-1", chatId: "chat-knowledge" },
  firstResult: { status: "running", runId: "run-2", chatId: "chat-first", reason: null },
});

const folder = (path: string) => node({ id: path, name: path.split("/").at(-1)!, kind: "folder", parentId: path.split("/").slice(0, -1).join("/") || null, rootId: `/${path.split("/")[1]}` });
const file = (path: string, more: Partial<StorageNode> = {}) => node({ id: path, name: path.split("/").at(-1)!, kind: "file", parentId: path.split("/").slice(0, -1).join("/"), rootId: `/${path.split("/")[1]}`, createdAt: at(-9), updatedBy: BLAKE, ...more });
const treeOf = (...nodes: StorageNode[]) => loadTree(emptyTree, fullTree(nodes));

/** What a workspace holds the moment setup ends: the company's files and a folder's first pages, all in the person's name. */
const SET_UP = [
  folder("/General"),
  folder("/General/Company"),
  folder("/General/Company/brand"),
  file("/General/Company/company.md"),
  file("/General/Company/brand/logo.png"),
  file("/General/Company/brand/colors.md"),
  folder("/Sales"),
  file("/Sales/playbook.md", { createdAt: at(-1) }),
];
const SETUPS_CHATS = [
  { id: "chat-knowledge", createdBy: BLAKE.userId },
  { id: "chat-first", createdBy: BLAKE.userId },
];

const facts = (more: Partial<FirstDayFacts> = {}): FirstDayFacts => ({
  role: "owner",
  me: BLAKE.userId,
  now: Date.parse(at(5)),
  setup: SETUP,
  chats: SETUPS_CHATS,
  files: treeOf(...SET_UP),
  nothing: false,
  since: null,
  over: false,
  ...more,
});

describe("a new company's first day", () => {
  it("is there with what setup made: two chats, the company's files, the folders' first pages", () => {
    expect(firstDay(facts())).toBe("company");
    expect(firstDay(facts({ role: "admin" }))).toBe("company");
    // An agent is still writing.
    const written = file("/General/Company/voice.md", { createdAt: at(2), updatedBy: OTTERFLO });
    expect(firstDay(facts({ files: treeOf(...SET_UP, written) }))).toBe("company");
  });

  it("ends with the person's own first chat, not with somebody else's", () => {
    expect(firstDay(facts({ chats: [...SETUPS_CHATS, { id: "c-1", createdBy: BLAKE.userId }] }))).toBeNull();
    expect(firstDay(facts({ chats: [...SETUPS_CHATS, { id: "c-2", createdBy: SAM.userId }] }))).toBe("company");
  });

  it("ends with the person's own first file, not with somebody else's or an agent's", () => {
    const added = (updatedBy: StorageNode["updatedBy"]) => facts({ files: treeOf(...SET_UP, file("/General/plan.md", { createdAt: at(3), updatedBy })) });
    expect(firstDay(added(BLAKE))).toBeNull();
    expect(firstDay(added(SAM))).toBe("company");
    expect(firstDay(added(OTTERFLO))).toBe("company");
  });

  it("isn't ended by a change in what setup wrote, or by an old file that came back", () => {
    const changed = SET_UP.map((each) => (each.name === "company.md" ? { ...each, updatedAt: at(4), version: 2 } : each));
    expect(firstDay(facts({ files: treeOf(...changed) }))).toBe("company");
    expect(firstDay(facts({ files: treeOf(...SET_UP, file("/General/old.md", { createdAt: undefined, updatedAt: at(4) })) }))).toBe("company");
  });

  it("ends after 14 days", () => {
    expect(firstDay(facts({ now: Date.parse(FINISHED) + 14 * DAY - 1 }))).toBe("company");
    expect(firstDay(facts({ now: Date.parse(FINISHED) + 14 * DAY }))).toBeNull();
  });

  it("ends for good: deleting that chat doesn't bring it back", () => {
    expect(firstDay(facts({ over: true }))).toBeNull();
  });

  it("is there for a setup that was left in the middle, whose own files don't count", () => {
    const left = { ...SETUP, step: "people" as const, finishedAt: null };
    // It had made the team folders already, with their first pages.
    const made = SET_UP.map((each) => (each.id === "/Sales" ? { ...each, createdAt: at(-1.05) } : each));
    expect(firstDay(facts({ setup: left, files: treeOf(...made) }))).toBe("company");
    expect(firstDay(facts({ setup: left, now: Date.parse(at(-10)) + 14 * DAY }))).toBeNull();
    // A file of their own ends it, in such a folder too.
    for (const path of ["/General/plan.md", "/Sales/leads.csv"]) expect(firstDay(facts({ setup: left, files: treeOf(...made, file(path, { createdAt: at(3) })) })), path).toBeNull();
  });

  it("never shows to a member, or to the owner of an older workspace who has no chats", () => {
    expect(firstDay(facts({ role: "member", setup: null, since: "2026-12-01T09:00:00.000Z" }))).toBeNull();
    expect(firstDay(facts({ setup: null, chats: [], since: null }))).toBeNull();
  });
});

describe("somebody who has just joined", () => {
  const joined = (more: Partial<FirstDayFacts> = {}) => facts({ role: "member", me: SAM.userId, setup: null, chats: [], since: null, ...more });

  it("is welcomed on their first visit, until they have a chat", () => {
    expect(firstDay(joined())).toBe("joined");
    expect(firstDay(joined({ role: "admin" }))).toBe("joined");
    expect(firstDay(joined({ chats: [{ id: "c-1", createdBy: SAM.userId }] }))).toBeNull();
    expect(firstDay(joined({ since: at(-60) }))).toBeNull();
    expect(firstDay(joined({ over: true }))).toBeNull();
  });
});

describe("a workspace with nothing in it", () => {
  it("welcomes everybody for as long as it is empty", () => {
    for (const role of ["owner", "admin", "member"] as const) {
      expect(firstDay(facts({ role, setup: null, nothing: true, files: treeOf(folder("/General")), chats: [], since: at(-60) }))).toBe("empty");
      expect(firstDay(facts({ role, setup: null, nothing: true, files: treeOf(folder("/General")), chats: [], over: true }))).toBe("empty");
    }
  });

  it("comes after a new company's own first day", () => {
    expect(firstDay(facts({ nothing: true, files: treeOf(folder("/General")) }))).toBe("company");
  });
});

describe("what isn't known yet", () => {
  it("is not guessed", () => {
    expect(firstDay(facts({ setup: undefined }))).toBeUndefined();
    expect(firstDay(facts({ chats: undefined }))).toBeUndefined();
    expect(firstDay(facts({ files: emptyTree }))).toBeUndefined();
    expect(firstDay(facts({ setup: null, nothing: undefined }))).toBeUndefined();
    expect(firstDay(facts({ role: "member", setup: null, since: undefined }))).toBeUndefined();
    expect(firstDay(facts({ role: "member", setup: null, chats: undefined }))).toBeUndefined();
  });

  it("keeps nobody waiting whose first day is over", () => {
    expect(firstDay(facts({ setup: undefined, chats: undefined, files: emptyTree, nothing: undefined, since: undefined, over: true }))).toBeNull();
  });
});

describe("the parts of it", () => {
  it("count from the end of setup, or from its start while it isn't over", () => {
    expect(inFirstDays({ createdAt: at(-60), finishedAt: null }, Date.parse(at(-60)) + 14 * DAY)).toBe(false);
    expect(inFirstDays({ createdAt: at(-60), finishedAt: FINISHED }, Date.parse(at(-60)) + 14 * DAY)).toBe(true);
  });

  it("know whose chat and whose file it is", () => {
    expect(startedChat(SETUP, SETUPS_CHATS, BLAKE.userId)).toBe(false);
    const files = treeOf(...SET_UP, file("/Sales/leads.csv", { createdAt: at(3), updatedBy: SAM }));
    expect(broughtFile(SETUP, files)).toBe(true);
    expect(broughtFile(SETUP, files, BLAKE.userId)).toBe(false);
    expect(broughtFile(SETUP, treeOf(...SET_UP))).toBe(false);
  });
});
