import { describe, expect, it } from "vitest";
import type { KnowledgeNote } from "@/features/chats/knowledge-notes";
import { activityLines, changeText, filesChanged, isRunEnd, isRunStart, nameAlone, type ActivityFacts, type ActivityLine } from "../activity-lines";
import { emptyRunView, type RunApproval, type RunView } from "../run-events";
import { cardsOf } from "../run-facts";
import type { ActivityItem, Change, Run } from "../types";

const BLAKE = { userId: "u-blake", name: "Blake Parker", agent: null };
const RILEY = { userId: "u-riley", name: "Riley Moore", agent: null };
const JORDAN = { userId: "u-jordan", name: "Jordan Hayes", agent: null };
const OTTERFLO = { id: "opencode-builtin", name: "Otterflo" };
const byAgent = { ...BLAKE, agent: { id: "claude-code", name: "Claude Code" } };

const person = ({ userId, name }: { userId: string; name: string }) => ({ type: "user" as const, id: userId, name });
const agent = { type: "agent" as const, id: "claude-code", name: "Claude Code" };
const minute = (count: number) => new Date(Date.parse("2026-12-28T09:00:00.000Z") + count * 60_000).toISOString();

const version = (number: number, at: number, by: ActivityItem["by"], changes: Change[] | null, more: Partial<ActivityItem> = {}): ActivityItem => ({ type: "version", at: minute(at), by, version: number, changes, ...more });
const comment = (id: string, at: number, by: ActivityItem["by"], content: string): ActivityItem => ({ type: "comment", at: minute(at), by, comment: { id, taskId: "CS-33", content, author: by, createdAt: minute(at) } });

const run = (more: Partial<Run> = {}): Run => ({
  id: "run-1",
  workspaceId: "ws",
  kind: "task",
  chatId: null,
  taskId: "CS-33",
  agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" },
  model: { provider: "anthropic", id: "claude-opus-5-5" },
  startedBy: { userId: BLAKE.userId, name: BLAKE.name },
  status: "running",
  mode: "auto",
  budget: { maxCostCents: 500, maxMinutes: 30 },
  usage: { inputTokens: 0, outputTokens: 0, costCents: null },
  sandbox: null,
  summary: null,
  error: null,
  changedFiles: [],
  conflicts: [],
  contentHidden: false,
  createdAt: minute(10),
  startedAt: minute(10),
  finishedAt: null,
  ...more,
});
const runItem = (of: Run, by: ActivityItem["by"] = { ...BLAKE, agent: { id: of.agent.id, name: of.agent.name } }): ActivityItem => ({ type: "run", at: of.createdAt, by, run: of });

const say = (line: ActivityLine): string => (line.kind === "note" ? `note ${line.key}` : line.kind === "comment" ? `${nameAlone(line.by)}: ${line.comment.content}` : `${line.by.name} ${line.text}${line.kind === "end" && line.files ? ` · ${filesChanged(line.files)}` : ""}`);
const lines = (items: ActivityItem[], more: Partial<ActivityFacts> = {}) => activityLines({ items, me: BLAKE.userId, reviewer: null, ...more });
const said = (items: ActivityItem[], more: Partial<ActivityFacts> = {}) => lines(items, more).map(say);

/** What a run writes on its task by beginning and by ending. */
const BEGAN = version(2, 10, byAgent, [{ field: "status", from: "todo", to: "in_progress" }, { field: "assignee", from: person(JORDAN), to: agent }]);
const ENDED = version(3, 12, byAgent, [{ field: "status", from: "in_progress", to: "in_review" }, { field: "assignee", from: agent, to: person(BLAKE) }]);
const FINISHED = run({ status: "finished", finishedAt: minute(12), changedFiles: ["/Help/exports.md"] });

describe("a task's activity", () => {
  it("has the newest first, and says 'You' for whoever reads", () => {
    const items = [
      version(1, 0, JORDAN, []),
      comment("c-1", 1, RILEY, "Can we ship this on Friday?"),
      version(2, 2, BLAKE, [{ field: "assignee", from: person(JORDAN), to: person(BLAKE) }]),
    ];
    expect(said(items)).toEqual(["You took it from Jordan", "Riley Moore: Can we ship this on Friday?", "Jordan Hayes added it"]);
    expect(said(items, { me: JORDAN.userId })).toEqual(["Blake Parker took it from you", "Riley Moore: Can we ship this on Friday?", "You added it"]);
  });

  it("tells an agent's work in two lines, with what it wrote on the task by beginning and ending in them", () => {
    const items = [version(1, 0, JORDAN, []), runItem(FINISHED), BEGAN, ENDED];
    expect(said(items)).toEqual(["Claude Code finished · 1 file changed", "You gave it to Claude Code", "Jordan Hayes added it"]);
    // Whoever looks at it next is asked by the end. Its files stand above the description, so the line leaves them out.
    expect(said(items, { reviewer: person(RILEY), above: "run-1" })[0]).toBe("Claude Code finished and asked Riley to review it");
    expect(said(items, { reviewer: person(RILEY), above: "run-1", me: RILEY.userId })[0]).toBe("Claude Code finished and asked you to review it");
    expect(said(items, { me: RILEY.userId })[1]).toBe("Blake Parker gave it to Claude Code");
    expect(lines(items)[0]).toMatchObject({ kind: "end", at: minute(12), by: { inFull: "Claude Code for Blake Parker" } });
  });

  it("names whoever was to look at it then, not who does now", () => {
    const later = version(4, 30, BLAKE, [{ field: "reviewer", from: person(RILEY), to: person(JORDAN) }]);
    const items = [version(1, 0, JORDAN, []), runItem(FINISHED), BEGAN, ENDED, later];
    expect(said(items, { reviewer: person(JORDAN) }).slice(0, 2)).toEqual(["You asked Jordan to review it", "Claude Code finished and asked Riley to review it · 1 file changed"]);
    // A version too old to compare may have changed it.
    expect(said([...items.slice(0, 4), version(4, 30, BLAKE, null)], { reviewer: person(JORDAN) })[1]).toBe("Claude Code finished · 1 file changed");
  });

  it("says how a run ended when it didn't finish, and who stopped it where that is known", () => {
    const back = version(3, 12, byAgent, [{ field: "assignee", from: agent, to: person(BLAKE) }]);
    const ended = (status: Run["status"]) => [runItem(run({ status, finishedAt: minute(12) })), BEGAN, back];
    expect(said(ended("failed"))[0]).toBe("Claude Code stopped with an error");
    expect(said(ended("stopped"))[0]).toBe("Claude Code was stopped");
    const view = (more: Partial<RunView>): RunView => ({ ...emptyRunView, status: "stopped", ended: true, ...more });
    expect(said(ended("stopped"), { live: { runId: "run-1", view: view({ stoppedBy: "Riley Moore", stoppedById: RILEY.userId }) } })[0]).toBe("Riley Moore stopped Claude Code");
    expect(said(ended("stopped"), { live: { runId: "run-1", view: view({ stoppedBy: "Blake Parker", stoppedById: BLAKE.userId }) } })[0]).toBe("You stopped Claude Code");
  });

  it("waits for a run's end until it is known when that was", () => {
    const view: RunView = { ...emptyRunView, status: "finished", ended: true, changedFiles: ["/a.md"] };
    expect(said([runItem(run())], { live: { runId: "run-1", view } })).toEqual(["You gave it to Claude Code"]);
    expect(said([runItem(run({ finishedAt: minute(12) }))], { live: { runId: "run-1", view } })[0]).toBe("Claude Code finished · 1 file changed");
  });

  it("names a question that waits, and no longer once it is answered", () => {
    const asks = (more: Partial<RunApproval> & Record<string, unknown> = {}): RunApproval =>
      ({ id: "ap-1", runId: "run-1", tool: "write_file", title: "Save plan.md", details: "", input: {}, requestedFor: { userId: BLAKE.userId, name: BLAKE.name }, createdAt: minute(11), status: "pending", expiresAt: null, resolved: null, ...more }) as RunApproval;
    const during = (approval: RunApproval, me = BLAKE.userId) => {
      const view: RunView = { ...emptyRunView, status: "waiting_approval", approvals: [approval] };
      return said([runItem(run())], { me, live: { runId: "run-1", view }, cards: cardsOf(view, true, null) });
    };
    expect(during(asks())).toEqual(["Claude Code asks you: Save plan.md?", "You gave it to Claude Code"]);
    expect(during(asks(), RILEY.userId)[0]).toBe("Claude Code asks Blake: Save plan.md?");
    expect(during(asks({ hidden: true, sources: ["Customer data"] }), RILEY.userId)[0]).toBe("Claude Code asks Blake something you can't see");
    expect(during(asks({ resolved: { status: "allowed", decision: "allow_once" } }))).toEqual(["You gave it to Claude Code"]);
  });

  it("says who started an agent when that was another agent, or a routine", () => {
    const lead = { agent: { id: "claude-code", name: "Claude Code" } };
    const helper = run({ agent: { id: "opencode", name: "OpenCode", harness: "opencode" }, status: "finished", finishedAt: minute(12) });
    const by = { ...BLAKE, agent: { id: "opencode", name: "OpenCode" }, lead };
    expect(said([runItem(helper, by)])).toEqual(["OpenCode, started by Claude Code, finished", "Claude Code started OpenCode for you"]);
    expect(said([runItem(helper, by)], { me: RILEY.userId })[1]).toBe("Claude Code started OpenCode for Blake");
    expect(said([runItem(run({ routineId: "routine-1" }))])).toEqual(["Your routine gave it to Claude Code"]);
    expect(said([runItem(run({ routineId: "routine-1" }))], { me: RILEY.userId })).toEqual(["Blake Parker's routine gave it to Claude Code"]);
  });

  it("puts what was remembered and saved in its place by time", () => {
    const note = (key: string, at: number) => ({ key, at: minute(at), runId: null, type: "memory", note: {} }) as unknown as KnowledgeNote;
    const items = [version(1, 0, JORDAN, []), comment("c-1", 5, BLAKE, "Three bullets, please.")];
    expect(said(items, { notes: [note("early", -5), note("mid", 3), note("late", 9)] })).toEqual(["note late", "You: Three bullets, please.", "note mid", "Jordan Hayes added it", "note early"]);
  });

  it("makes one line of a stretch of writing", () => {
    const edits = [3, 8, 20, 50, 200].map((at, index) => version(index + 2, at, BLAKE, [{ field: "description" }]));
    const all = lines([version(1, 0, JORDAN, []), ...edits, version(9, 201, RILEY, [{ field: "description" }])]);
    expect(all.map((line) => [say(line), line.at])).toEqual([
      ["Riley Moore edited the description", minute(201)],
      ["You edited the description", minute(200)],
      ["You edited the description", minute(50)],
      ["Jordan Hayes added it", minute(0)],
    ]);
  });

  it("says that a file was mended, by a person here and by an agent anywhere", () => {
    const fixed = version(2, 5, BLAKE, [{ field: "status", from: null, to: "in_progress" }]);
    expect(said([version(1, 0, BLAKE, []), fixed], { fixOf: (number) => (number === 2 ? { note: null } : null) })[0]).toBe("You fixed the file · status back to In progress");
    expect(said([version(1, 0, BLAKE, []), version(2, 5, BLAKE, [])], { fixOf: (number) => (number === 2 ? { note: "status back to Done" } : null) })[0]).toBe("You fixed the file · status back to Done");
    expect(said([version(1, 0, BLAKE, []), version(2, 5, byAgent, [], { fixed: true })])[0]).toBe("Claude Code fixed the file");
  });

  it("leaves out what nobody needs to read", () => {
    expect(said([version(1, 0, BLAKE, []), version(2, 5, BLAKE, [{ field: "rank", from: "a", to: "b" }]), version(3, 6, BLAKE, [{ field: "parent", from: null, to: "DEV-1" }])])).toEqual(["You added it"]);
    expect(said([version(1, 0, BLAKE, []), version(2, 5, BLAKE, []), version(3, 70, BLAKE, null), version(4, 140, BLAKE, [], { restoredFrom: 1 })])).toEqual(["You went back to version 1", "You changed the task", "You edited the file", "You added it"]);
  });
});

describe("what a change says", () => {
  const blake = person(BLAKE);
  const text = (field: string, from: unknown, to: unknown, by: typeof blake | typeof agent = blake) => changeText({ field, from, to }, by, BLAKE.userId);

  it("tells who has it now by who gave it", () => {
    expect(text("assignee", null, blake)).toBe("took it");
    expect(text("assignee", { type: "agent", ...OTTERFLO }, blake)).toBe("took it from Otterflo");
    expect(text("assignee", blake, person(RILEY))).toBe("gave it to Riley");
    expect(text("assignee", null, blake, agent)).toBe("gave it to you");
    expect(text("assignee", null, { type: "agent", ...OTTERFLO })).toBe("assigned it to Otterflo");
    expect(text("assignee", person(RILEY), null)).toBe("unassigned it");
    expect(text("assignee", { type: "user", id: "gone", name: "Former member" }, blake)).toBe("took it from Former member");
  });

  it("tells who is asked to look at it", () => {
    expect(text("reviewer", null, person(RILEY))).toBe("asked Riley to review it");
    expect(text("reviewer", null, blake, agent)).toBe("asked you to review it");
    expect(text("reviewer", person(RILEY), blake)).toBe("took on the review");
    expect(text("reviewer", person(RILEY), null)).toBe("took Riley off the review");
    expect(text("reviewer", blake, null)).toBe("left the review");
  });

  it("tells the rest in plain words", () => {
    expect(text("status", "todo", "in_review")).toBe("moved it to In review");
    expect(text("status", "todo", "doing")).toBeNull();
    expect(text("title", "Emails", "Launch emails")).toBe("renamed it to “Launch emails”");
    expect(text("priority", "none", "urgent")).toBe("set the priority to Urgent");
    expect(text("priority", "high", "none")).toBe("removed the priority");
    expect(text("labels", [], ["exports"])).toBe("added the label exports");
    expect(text("labels", ["a", "b", "c"], ["c"])).toBe("removed the labels a, b");
    expect(text("labels", ["a"], ["b"])).toBe("changed the labels");
    expect(text("due", null, `${new Date().getFullYear()}-12-29`)).toBe("set the due date to Dec 29");
    expect(text("due", "2026-12-29", null)).toBe("removed the due date");
    expect(text("design", null, "/Design/Invite screen")).toBe("linked a design");
    expect(text("id", null, "CS-33")).toBe("gave it the ID CS-33");
  });

  it("joins several into one sentence, in the order people care about", () => {
    const changes: Change[] = [{ field: "description" }, { field: "due", from: null, to: null }, { field: "assignee", from: null, to: person(RILEY) }, { field: "status", from: "todo", to: "in_review" }];
    expect(said([version(1, 0, BLAKE, []), version(2, 5, byAgent, changes)])[0]).toBe("Claude Code moved it to In review, gave it to Riley, removed the due date and edited the description");
  });
});

describe("what an agent writes by beginning and ending", () => {
  it("is told apart from what it does to the task on the way", () => {
    expect(isRunStart(BEGAN, [run()])).toBe(true);
    expect(isRunStart(version(2, 10, byAgent, []), [run()])).toBe(true);
    expect(isRunStart(version(2, 14, byAgent, BEGAN.changes!), [run()])).toBe(false);
    expect(isRunStart({ ...BEGAN, by: BLAKE }, [run()])).toBe(false);
    expect(isRunStart(version(2, 10, byAgent, [{ field: "status", from: "todo", to: "done" }]), [run()])).toBe(false);
    expect(isRunEnd(ENDED, FINISHED)).toBe(true);
    expect(isRunEnd(ENDED, run())).toBe(false);
    expect(isRunEnd(version(3, 12, byAgent, [...ENDED.changes!, { field: "reviewer", from: null, to: person(RILEY) }]), FINISHED)).toBe(false);
    expect(isRunEnd(version(3, 12, byAgent, [{ field: "assignee", from: agent, to: person(RILEY) }]), FINISHED)).toBe(false);
  });
});
