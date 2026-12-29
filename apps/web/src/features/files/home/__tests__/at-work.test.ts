import { describe, expect, it } from "vitest";
import type { ChatAbout, ChatWork } from "@/features/chats/chat-work";
import type { ActiveRunEntry } from "@/features/runs/api";
import { isStill, runningRow, type RunningRow } from "@/features/runs/running";
import type { Team } from "@/lib/api/types";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import { chatsAtWork, clockFrom, workNote, workRows, type WorkFacts } from "../at-work";
import { placesOf } from "../place";

const BLAKE = { userId: "u-blake", name: "Blake Parker" };
const RILEY = { userId: "u-riley", name: "Riley Moore" };
const PRIVATE = "0f2b6c1e-7a53-8c1d-9e4f-2b7d90c1aa10";

const team = (id: string, name: string, key: string, rootId: string) => ({ id, name, key, rootId, color: "indigo", icon: "code", isGeneral: false, memberCount: 3, isMember: true }) as Team;
const DEVELOPMENT = team("t-dev", "Development", "DEV", "r-dev");
const SALES = team("t-sales", "Sales", "NEW", "r-sales");

const node = (id: string, parentId: string | null, name: string, rootId: string): TreeNode => ({
  id,
  parentId,
  rootId,
  kind: name.endsWith(".md") ? "file" : "folder",
  name,
  path: "",
  updatedAt: "2026-12-26T09:00:00.000Z",
  updatedBy: { ...BLAKE, agent: null },
});
const tree = loadTree(emptyTree, {
  full: true,
  cursor: "9",
  removed: [],
  nodes: [
    node("r-dev", null, "Development", "r-dev"),
    node("d-tasks", "r-dev", "Tasks", "r-dev"),
    node("n-55", "d-tasks", "DEV-55 Exports people can schedule.md", "r-dev"),
    node("r-sales", null, "Sales", "r-sales"),
    node("s-tasks", "r-sales", "Tasks", "r-sales"),
    // Sales had another key when it made this task.
    node("n-old", "s-tasks", "SAL-3 Call the first ten.md", "r-sales"),
    node("n-brief", "r-sales", "brief.md", "r-sales"),
    node(PRIVATE, null, "Private", PRIVATE),
  ],
});
const places = placesOf(tree, new Map([DEVELOPMENT, SALES].map((each) => [each.rootId, each])));

const entry = (id: string, patch: Partial<ActiveRunEntry> = {}): ActiveRunEntry => ({
  id,
  kind: "chat",
  title: `Chat ${id}`,
  target: { chatId: `chat-${id}` },
  status: "running",
  waiting: null,
  currentStep: "Running the tests",
  place: { kind: "cloud", name: "Otterflo cloud" },
  startedAt: "2026-12-26T14:00:00.000Z",
  costUsd: 0.2,
  agent: { id: "otterflo", name: "Otterflo" },
  startedBy: BLAKE,
  canStop: true,
  helpers: null,
  ...patch,
});
const running = (id: string, patch: Partial<ActiveRunEntry> = {}): RunningRow => runningRow(entry(id, patch), null, BLAKE.userId)!;
const about = (patch: Partial<ChatAbout>): ChatWork => ({
  chatId: "",
  about: { kind: "repo", name: "acme-app", path: "/Development/acme-app", nodeId: "n-app", teamId: "t-dev", mountId: "m-1", branch: "fix/invite-bounce", ...patch },
  changes: null,
  pullRequest: null,
});
const facts = (patch: Partial<WorkFacts> = {}): WorkFacts => ({ chats: {}, tree, places, routines: new Map(), ...patch });
const rows = (list: RunningRow[], patch?: Partial<WorkFacts>) => workRows(list, BLAKE.userId, facts(patch));

describe("workRows", () => {
  it("has the reader's own first, and the one longest at it before the others", () => {
    const at = (time: string, startedBy = BLAKE) => ({ startedAt: `2026-12-26T${time}:00.000Z`, startedBy });
    const list = [running("a", at("14:10")), running("b", at("09:00", RILEY)), running("c", at("13:00")), running("d", at("08:00", RILEY)), running("e", { startedAt: "" })];
    expect(rows(list).map((row) => row.run.id)).toEqual(["c", "a", "e", "d", "b"]);
  });

  it("has a branch for a repository's work only", () => {
    const chats = { "chat-a": about({}), "chat-b": about({ kind: "file", name: "roadmap.md", branch: null }), "chat-c": about({ branch: null }) };
    expect(rows(["a", "b", "c", "d"].map((id, index) => running(id, { startedAt: `2026-12-26T0${index}:00:00.000Z` })), { chats }).map((row) => row.branch)).toEqual(["fix/invite-bounce", null, null, null]);
  });

  it("says which team folder it works in, and nothing where the app doesn't know", () => {
    const placeOf = (run: RunningRow, patch?: Partial<WorkFacts>) => {
      const { place } = rows([run], patch)[0]!;
      return place?.kind === "team" ? place.team.name : (place?.kind ?? null);
    };
    const chat = running("a");
    expect(placeOf(chat, { chats: { "chat-a": about({}) } })).toBe("Development");
    expect(placeOf(chat, { chats: { "chat-a": about({ kind: "file", teamId: null, branch: null }) } })).toBe("private");
    expect(placeOf(chat, { chats: { "chat-a": about({ teamId: "t-gone" }) } })).toBeNull();
    expect(placeOf(chat)).toBeNull();
    expect(placeOf(running("b", { kind: "task", target: { taskId: "DEV-55" } }))).toBe("Development");
    // The key is another team's by now: the task's own file says where it is.
    expect(placeOf(running("b", { kind: "task", target: { taskId: "SAL-3" } }))).toBe("Sales");
    expect(placeOf(running("b", { kind: "task", target: { taskId: "DEV-5" } }))).toBeNull();
    expect(placeOf(running("c", { kind: "fix", target: { path: "/Sales/brief.md" } }))).toBe("Sales");
    expect(placeOf(running("d", { kind: "routine", target: { routineId: "routine-1" } }), { routines: new Map([["routine-1", "t-sales"]]) })).toBe("Sales");
    expect(placeOf(running("d", { kind: "routine", target: { routineId: "routine-1" } }))).toBeNull();
  });
});

describe("workNote", () => {
  const note = (patch: Partial<ActiveRunEntry>) => workNote(running("a", patch), BLAKE.userId);

  it("says what the agent does now, and nothing before its first step", () => {
    expect(note({})).toBe("Running the tests");
    expect(note({ currentStep: null })).toBeNull();
    expect(note({ status: "queued", currentStep: null })).toBe("Queued");
  });

  it("asks the reader's question, and names who else it waits for", () => {
    expect(note({ status: "waiting_approval", waiting: { kind: "approval", label: "Merge #217 Remove the old export?" } })).toBe("Merge #217 Remove the old export?");
    expect(note({ status: "waiting_approval", startedBy: RILEY, currentStep: null })).toBe("Waiting for Riley");
    expect(note({ status: "waiting_approval", startedBy: { userId: "u-x", name: "" }, currentStep: null })).toBe("Waiting for an answer");
    expect(note({ status: "waiting_approval" })).toBe("Waiting for an answer");
  });

  it("says how many subagents a lead waits for", () => {
    expect(note({ status: "waiting_helpers", helpers: { going: 2, total: 3 } })).toBe("Waiting for 2 of 3 subagents");
  });
});

describe("the dots and the clock", () => {
  it("lie still for a run that hasn't begun, one that waits for somebody else, and a lead whose agents have all ended", () => {
    const waiting = { kind: "approval" as const, label: "Merge #217?" };
    expect(isStill(running("a"))).toBe(false);
    expect(isStill(running("a", { status: "queued" }))).toBe(true);
    // One that waits for the reader keeps them, beside its amber tag.
    expect(isStill(running("a", { status: "waiting_approval", waiting }))).toBe(false);
    expect(isStill(running("a", { status: "waiting_approval", startedBy: RILEY }))).toBe(true);
    // The card came before the list says that the run waits.
    expect(isStill(running("a", { waiting }))).toBe(false);
    // A lead asked something and waits for its agents: they go on.
    expect(isStill(running("a", { status: "waiting_helpers", waiting, helpers: { going: 1, total: 3 } }))).toBe(false);
    expect(isStill(running("a", { status: "waiting_helpers", helpers: { going: 1, total: 3 } }))).toBe(false);
    expect(isStill(running("a", { status: "waiting_helpers", helpers: { going: 0, total: 3 } }))).toBe(true);
  });

  it("have no clock for a lead that waits for the agents it started", () => {
    expect(clockFrom(running("a"))).toBe("2026-12-26T14:00:00.000Z");
    expect(clockFrom(running("a", { status: "waiting_helpers", helpers: { going: 1, total: 3 } }))).toBeNull();
  });
});

describe("chatsAtWork", () => {
  it("tells the chats an agent works in from those that wait for the reader, and leaves out what waits for someone else", () => {
    const waiting = { kind: "approval" as const, label: "Send it?" };
    expect(
      chatsAtWork([
        entry("a"),
        entry("b", { status: "waiting_approval", waiting }),
        entry("c", { status: "waiting_approval", startedBy: RILEY }),
        entry("d", { kind: "task", target: { taskId: "DEV-55" } }),
        entry("e", { status: "waiting_approval", waiting, target: { chatId: "chat-a" } }),
        entry("f", { target: { chatId: "chat-b" } }),
      ]),
    ).toEqual({ "chat-a": "waiting", "chat-b": "waiting" });
  });

  it("leaves out a run that hasn't had its turn, and a lead whose agents have all ended", () => {
    expect(
      chatsAtWork([
        entry("a", { status: "queued" }),
        entry("b", { status: "waiting_helpers", helpers: { going: 0, total: 2 } }),
        entry("c", { status: "waiting_helpers", helpers: { going: 1, total: 2 } }),
      ]),
    ).toEqual({ "chat-c": "working" });
  });
});
