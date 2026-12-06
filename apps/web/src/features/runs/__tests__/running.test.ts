import { describe, expect, it } from "vitest";
import { workingWord } from "@/features/chats/working-words";
import { parseActiveRuns } from "../api";
import {
  costLabel,
  elapsedLabel,
  fileTitle,
  fixTitle,
  openOf,
  outcomeLine,
  outcomeOf,
  placeLabel,
  runningRows,
  runningSummary,
  summaryLine,
} from "../running";
import { AD_PATH, ALEX, card, entry, run, SAM, storeWithStreams } from "./helpers";

describe("the Running list's entries", () => {
  it("reads what the API sends, and leaves out what it can't read", () => {
    const [read] = parseActiveRuns([
      {
        id: "run-1",
        kind: "task",
        title: "Draft launch emails",
        target: { taskId: "MKT-12", chatId: 7 },
        status: "waiting_approval",
        waiting: { kind: "approval", label: "Save emails.md" },
        currentStep: "Write emails.md",
        place: { kind: "mac", name: "Alex's MacBook Pro" },
        startedAt: "2026-12-03T09:50:00.000Z",
        costUsd: 0.74,
        agent: { id: "claude-code", name: "Claude Code" },
        startedBy: ALEX,
        canStop: true,
      },
      { kind: "chat" },
      "nonsense",
    ]);
    expect(parseActiveRuns([{ kind: "chat" }, "nonsense"])).toEqual([]);
    expect(read).toMatchObject({
      id: "run-1",
      kind: "task",
      target: { taskId: "MKT-12" },
      status: "waiting_approval",
      waiting: { kind: "approval", label: "Save emails.md" },
      place: { kind: "mac", name: "Alex's MacBook Pro" },
      costUsd: 0.74,
      canStop: true,
    });
    expect(read!.target).not.toHaveProperty("chatId");
  });
});

describe("a row of the Running list", () => {
  it("names a fix by its file, a task by its key and title, and leads where the run is", () => {
    const [fix] = runningRows([entry()], () => null, ALEX.userId);
    expect(fix).toMatchObject({ title: "Fixing Instagram feed ad 4:5", taskKey: null, step: null, waiting: null });
    expect(openOf(fix!)).toEqual({ to: "sheet", runId: "run-fix", title: "Fixing Instagram feed ad 4:5", path: AD_PATH });

    const [task] = runningRows([entry({ id: "run-t", kind: "task", title: "Draft launch emails", target: { taskId: "MKT-12" } })], () => null, ALEX.userId);
    expect(task).toMatchObject({ title: "Draft launch emails", taskKey: "MKT-12" });
    expect(openOf(task!)).toEqual({ to: "task", taskId: "MKT-12", title: "Draft launch emails" });

    const [chat] = runningRows([entry({ id: "run-c", kind: "chat", title: "Summarize Q4 pipeline", target: { chatId: "chat-1" } })], () => null, ALEX.userId);
    expect(openOf(chat!)).toEqual({ to: "chat", chatId: "chat-1", title: "Summarize Q4 pipeline" });

    const [routine] = runningRows([entry({ id: "run-r", kind: "routine", title: "Monday metrics", target: { routineId: "r-1" } })], () => null, ALEX.userId);
    expect(openOf(routine!)).toEqual({ to: "sheet", runId: "run-r", title: "Monday metrics" });
  });

  it("puts the runs that wait for the person first", () => {
    const rows = runningRows(
      [entry({ id: "a" }), entry({ id: "b", waiting: { kind: "approval", label: "Save plan.md" } }), entry({ id: "c" })],
      () => null,
      ALEX.userId,
    );
    expect(rows.map((row) => row.id)).toEqual(["b", "a", "c"]);
  });

  it("moves live from working to waiting to ended as the run's events come", () => {
    const { store, streams } = storeWithStreams({ "run-fix": run() });
    const entries = [entry()];
    const rows = () => runningRows(entries, (id) => store.getRun(id), ALEX.userId);
    const release = store.watch("run-fix");
    const stream = streams.get("run-fix")!;

    stream.emit("run.started", { run: run() });
    stream.emit("step.started", { stepId: "s1", tool: { name: "read_file", server: "otterflo" }, title: "Read the Acme brand kit" });
    expect(rows()[0]).toMatchObject({ status: "running", step: "Reading the Acme brand kit", waiting: null });
    expect(runningSummary(rows())).toEqual({ running: 1, waiting: 0, toReview: 0 });

    stream.emit("step.finished", { stepId: "s1", status: "ok", summary: "6 colors" });
    stream.emit("step.started", { stepId: "s2", tool: { name: "write_file", server: "otterflo" }, title: "Save Instagram feed ad 4:5.html" });
    stream.emit("approval.requested", { approval: card() });
    expect(rows()[0]).toMatchObject({ status: "waiting_approval", waiting: { kind: "approval", label: "Save Instagram feed ad 4:5.html" } });
    expect(runningSummary(rows(), 2)).toEqual({ running: 1, waiting: 1, toReview: 2 });

    stream.emit("approval.resolved", { approvalId: "ap-1", status: "allowed", decision: "allow_once", by: ALEX });
    expect(rows()[0]).toMatchObject({ status: "running", waiting: null });

    stream.emit("run.finished", { status: "finished", summary: "Recolored 110 layers.", usage: { inputTokens: 10, outputTokens: 5, costCents: 3 }, changedFiles: [AD_PATH], conflicts: [] });
    // It left the list at once, before the next read.
    expect(rows()).toEqual([]);
    expect(runningSummary(rows())).toEqual({ running: 0, waiting: 0, toReview: 0 });
    release();
  });

  it("doesn't wait for the person when the card waits for someone else", () => {
    const { store, streams } = storeWithStreams({ "run-fix": run() });
    store.watch("run-fix");
    const stream = streams.get("run-fix")!;
    stream.emit("run.started", { run: run() });
    stream.emit("approval.requested", { approval: card({ requestedFor: SAM }) });
    const [row] = runningRows([entry()], (id) => store.getRun(id), ALEX.userId);
    expect(row).toMatchObject({ status: "waiting_approval", waiting: null });
  });

  it("never lists a run the API left out, even one this tab follows", () => {
    // An owner's status bar follows Sam's private chat run; the Running list (the API's) doesn't have it.
    const { store, streams } = storeWithStreams({ "run-sam": run({ id: "run-sam", kind: "chat", chatId: "chat-sam", startedBy: SAM, path: null }) });
    store.setListedRuns([run({ id: "run-sam", kind: "chat", chatId: "chat-sam", startedBy: SAM, path: null })]);
    store.watch("run-sam");
    streams.get("run-sam")!.emit("run.started", { run: run({ id: "run-sam", startedBy: SAM }) });
    expect(store.getActiveRuns().map((active) => active.runId)).toContain("run-sam");
    const rows = runningRows([entry()], (id) => store.getRun(id), ALEX.userId);
    expect(rows.map((row) => row.id)).toEqual(["run-fix"]);
  });
});

describe("the Running list's words", () => {
  it("says how long, what it cost, and where", () => {
    const now = Date.parse("2026-12-03T10:00:00.000Z");
    expect(elapsedLabel("2026-12-03T09:59:59.500Z", now)).toBe("Just started");
    expect(elapsedLabel("2026-12-03T09:59:20.000Z", now)).toBe("40 s");
    expect(elapsedLabel("2026-12-03T09:54:00.000Z", now)).toBe("6 min");
    expect(costLabel(0.74)).toBe("$0.74");
    expect(costLabel(0.004)).toBe("under $0.01");
    expect(costLabel(0)).toBeNull();
    expect(costLabel(null)).toBeNull();
    expect(placeLabel({ kind: "cloud", name: "Otterflo cloud" })).toBe("Otterflo cloud");
    expect(placeLabel({ kind: "mac", name: "Alex's MacBook Pro" })).toBe("Alex's MacBook Pro");
    expect(placeLabel({ kind: "server", name: "Acme build server" })).toBe("Acme build server");
    expect(summaryLine({ running: 2, toReview: 5 })).toBe("2 running · 5 to review");
    expect(summaryLine({ running: 0, toReview: 0 })).toBe("Nothing running");
  });

  it("names a fixed file as people say it", () => {
    expect(fileTitle(AD_PATH)).toBe("Instagram feed ad 4:5");
    expect(fileTitle("/Marketing/Spring launch/Designs/Spring ads/design.json")).toBe("Spring ads");
    expect(fixTitle("/Marketing/tasks/MKT-1 Draft launch emails.md")).toBe("Fixing MKT-1 Draft launch emails");
  });

  it("says how a run stands: working, fixed, couldn't fix it, stopped", () => {
    const working = { status: "running" as const, ended: false, changedFiles: [] };
    expect(outcomeOf("fix", working)).toBe("working");
    expect(outcomeOf("fix", { status: "finished", ended: true, changedFiles: [AD_PATH] })).toBe("fixed");
    expect(outcomeOf("fix", { status: "finished", ended: true, changedFiles: [] })).toBe("unfixed");
    expect(outcomeOf("fix", { status: "failed", ended: true, changedFiles: [] })).toBe("unfixed");
    expect(outcomeOf("chat", { status: "failed", ended: true, changedFiles: [] })).toBe("failed");
    expect(outcomeOf("task", { status: "stopped", ended: true, changedFiles: [] })).toBe("stopped");
    expect(outcomeLine("working", "Read the Acme brand kit", null)).toEqual({ text: "Read the Acme brand kit" });
    expect(outcomeLine("working", null, { kind: "approval", label: "Save plan.md" })).toEqual({ text: "Waiting for you · Save plan.md" });
    // With nothing more to say, the run's otter word, which screen readers hear as "Working".
    expect(outcomeLine("working", null, null, "run-1")).toEqual({ text: workingWord("run-1"), spoken: "Working" });
    expect(outcomeLine("unfixed", null, null)).toEqual({ text: "Couldn't fix it" });
  });
});
