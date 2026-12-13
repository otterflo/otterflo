import { partsText } from "@otterflo/agent-registry/step-names";
import { describe, expect, it } from "vitest";
import { applyRunEvents, emptyRunState, type RunState } from "../run-state";
import { parseRunEvent, type Run, type RunEvent } from "../run-types";
import {
  liveLabel,
  lineSummary,
  longDuration,
  planSummary,
  planText,
  runPieces,
  runStatusLine,
  thoughtLabel,
  workedLine,
  type RunPiece,
  type WorkLine,
} from "../work-lines";
import { workingWord } from "../working-words";

/*
 * The approved chat flow, as plain data: everything between two of the agent's messages folds into
 * one work line, repeats group, a card stands alone while it waits and folds in once answered,
 * thinking opens the line, the plan sits above it, hidden steps name only their place, and the run
 * header says how long it worked and who pays.
 */

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const T0 = Date.parse("2026-12-03T10:00:00.000Z");

function run(partial: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    workspaceId: "ws",
    kind: "chat",
    chatId: "chat-1",
    taskId: null,
    agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" },
    model: { provider: "anthropic", id: "claude-sonnet-5-5" },
    startedBy: ALEX,
    status: "running",
    mode: "ask_before_changes",
    budget: { maxCostCents: 500, maxMinutes: 30 },
    usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
    sandbox: null,
    summary: null,
    error: null,
    changedFiles: [],
    conflicts: [],
    contentHidden: false,
    createdAt: "2026-12-03T10:00:00.000Z",
    startedAt: "2026-12-03T10:00:00.000Z",
    finishedAt: null,
    ...partial,
  };
}

type Raw = [string, Record<string, unknown>];

/** The state after these events, each `seconds` after T0 when it says (`at`), else one second apart. */
function stateOf(raw: Raw[]): RunState {
  const events = raw
    .map(([type, data], index) => parseRunEvent(type, { seq: index + 1, at: new Date(T0 + index * 1000).toISOString(), ...data }))
    .filter((event): event is RunEvent => event !== null);
  return applyRunEvents({ ...emptyRunState("run-1"), run: run() }, events);
}

const started: Raw = ["run.started", { run: run() }];
const step = (stepId: string, name: string, server: string, title: string, extra: Record<string, unknown> = {}): Raw => [
  "step.started",
  { stepId, tool: { name, server }, title, ...extra },
];
const done = (stepId: string, summary = "Done", extra: Record<string, unknown> = {}): Raw => ["step.finished", { stepId, status: "ok", summary, ...extra }];
const says = (text: string): Raw => ["message.completed", { messageId: `m-${text.length}`, text }];
const finished: Raw = ["run.finished", { status: "finished", summary: null, usage: { inputTokens: 10, outputTokens: 5, costCents: 6 }, changedFiles: [], conflicts: [] }];

const lines = (pieces: RunPiece[]): WorkLine[] => pieces.flatMap((piece) => (piece.kind === "work" ? [piece.line] : []));
const summaryOf = (line: WorkLine) => partsText(lineSummary(line, ALEX.userId));
const liveOf = (line: WorkLine) => partsText(liveLabel(line, ALEX.userId, "run-1").parts);

describe("one work line between messages", () => {
  it("folds every step between two messages into one line, closed into what it did once the agent writes", () => {
    const state = stateOf([
      started,
      step("s1", "search", "otterflo", 'Search "social media"'),
      done("s1"),
      step("s2", "get_task", "otterflo", "Get task", { paths: ["/Marketing/tasks/MKT-1 Find 10 social media videos.md"] }),
      done("s2"),
      step("s3", "read", "sandbox", "Read Marketing/brand.md", { paths: ["/Marketing/brand.md"] }),
      done("s3"),
      step("s4", "read", "sandbox", "Read social-video-inspiration.md", { paths: ["/Marketing/campaigns/social-video-inspiration.md"] }),
      done("s4"),
      says("Done. I filled the table."),
    ]);
    const pieces = runPieces(state);
    expect(pieces.map((piece) => piece.kind)).toEqual(["work", "text"]);
    const [line] = lines(pieces);
    expect(line).toMatchObject({ live: false, stepCount: 4 });
    expect(summaryOf(line!)).toBe('Searched your workspace for "social media", opened MKT-1 and read 2 files');
    // The key and the files are parts that open them.
    expect(lineSummary(line!, ALEX.userId)).toContainEqual({ text: "MKT-1", taskId: "MKT-1" });
  });

  it("starts a new line after a message the agent writes mid-run, and keeps the last one live", () => {
    const state = stateOf([
      started,
      step("s1", "read_file", "otterflo", "Read /Marketing/brand.md"),
      done("s1"),
      says("Reading the brand voice first."),
      step("s2", "websearch", "sandbox", 'Search the web for "launch videos"'),
    ]);
    const pieces = runPieces(state);
    expect(pieces.map((piece) => piece.kind)).toEqual(["work", "text", "work"]);
    const [first, second] = lines(pieces);
    expect(first).toMatchObject({ live: false, stepCount: 1 });
    expect(summaryOf(first!)).toBe("Read brand.md");
    expect(second).toMatchObject({ live: true, stepCount: 1 });
    expect(liveOf(second!)).toBe('Searching the web for "launch videos"');
  });

  it("groups repeats inside the line, and the groups open to their steps", () => {
    const queries = ["B2B launch videos", "SaaS launch video", "short product teaser"];
    const state = stateOf([
      started,
      ...queries.flatMap((query, index) => [step(`w${index}`, "websearch", "sandbox", `Search the web for "${query}"`), done(`w${index}`)]),
      step("r1", "read_file", "otterflo", "Read /Marketing/brand.md"),
      done("r1"),
      says("Found them."),
    ]);
    const [line] = lines(runPieces(state));
    expect(line!.items.map((item) => item.kind)).toEqual(["group", "step"]);
    const group = line!.items[0]!;
    expect(group.kind === "group" ? group.steps.map((each) => each.stepId) : []).toEqual(["w0", "w1", "w2"]);
    expect(summaryOf(line!)).toBe("Searched the web 3 times and read brand.md");
  });

  it("says the step it is on with a count of steps, and which of many it started at once", () => {
    const urls = Array.from({ length: 10 }, (_, index) => `https://acme.example/video/${index}`);
    const state = stateOf([
      started,
      step("s1", "read_file", "otterflo", "Read /Marketing/brand.md"),
      done("s1"),
      ...urls.map((url, index) => step(`f${index}`, "webfetch", "sandbox", `Fetch ${url}`, { input: { url } })),
      done("f0"),
      done("f1"),
      done("f2"),
    ]);
    const [line] = lines(runPieces(state));
    expect(line).toMatchObject({ live: true, stepCount: 11 });
    expect(liveOf(line!)).toBe("Reading page 4 of 10");
  });

  it("shows a live line while the agent works before its first step, and none for a queued run", () => {
    expect(lines(runPieces(stateOf([started])))).toEqual([expect.objectContaining({ live: true, items: [] })]);
    // The run's otter word, which screen readers hear as "Working".
    const [line] = lines(runPieces(stateOf([started])));
    expect(liveLabel(line!, ALEX.userId, "run-1")).toEqual({ parts: [workingWord("run-1")], tone: "working", spoken: "Working" });
    expect(workingWord("run-1")).not.toBe("Working");
    // Between steps it has nothing more exact to say either.
    const between = lines(runPieces(stateOf([started, step("s1", "read_file", "otterflo", "Read /Marketing/brand.md"), done("s1")])))[0]!;
    expect(liveOf(between)).toBe(workingWord("run-1"));
    expect(runPieces({ ...emptyRunState("run-1"), status: "queued" })).toEqual([]);
  });

  it("closes the last line when the run ends without writing", () => {
    const state = stateOf([started, step("s1", "read_file", "otterflo", "Read /Marketing/brand.md"), done("s1"), finished]);
    expect(lines(runPieces(state))).toEqual([expect.objectContaining({ live: false, stepCount: 1 })]);
  });
});

describe("approvals", () => {
  const card = {
    id: "ap-1",
    runId: "run-1",
    tool: "write_file",
    title: "Save social-video-inspiration.md",
    details: "Otterflo wants to save it.",
    input: { path: "/Marketing/campaigns/social-video-inspiration.md" },
    requestedFor: ALEX,
    createdAt: "2026-12-03T10:00:05.000Z",
    status: "pending",
  };
  const before: Raw[] = [
    started,
    step("s1", "read_file", "otterflo", "Read /Marketing/brand.md"),
    done("s1"),
    step("s2", "write_file", "otterflo", "Save /Marketing/campaigns/social-video-inspiration.md"),
    ["approval.requested", { approval: card }],
  ];

  it("stands on its own below the line while it waits, and the line says so", () => {
    const pieces = runPieces(stateOf(before));
    expect(pieces.map((piece) => piece.kind)).toEqual(["work", "approval"]);
    const [line] = lines(pieces);
    expect(liveLabel(line!, ALEX.userId)).toEqual({ parts: ["Waiting for you"], tone: "waiting" });
    expect(partsText(liveLabel(line!, SAM.userId).parts)).toBe("Waiting for Alex");
  });

  it("folds into the line as a step once answered, before the step it held", () => {
    const state = stateOf([
      ...before,
      ["approval.resolved", { approvalId: "ap-1", status: "allowed", decision: "allow_once", by: ALEX }],
      done("s2", "Saved version 4"),
      says("Done."),
    ]);
    const pieces = runPieces(state);
    expect(pieces.map((piece) => piece.kind)).toEqual(["work", "text"]);
    const [line] = lines(pieces);
    expect(line!.items.map((item) => item.kind)).toEqual(["step", "approval", "step"]);
    const folded = line!.items[1]!;
    expect(folded.kind === "approval" ? folded.approval.id : null).toBe("ap-1");
    // A sentence of several keeps to the point; the step itself says "(version 4)".
    expect(summaryOf(line!)).toBe("Read brand.md and saved social-video-inspiration.md");
  });
});

describe("a long stretch of work", () => {
  it("keeps what the agent did and leaves out what it only looked around at, when there is too much to say", () => {
    const state = stateOf([
      started,
      step("s1", "search", "otterflo", 'Search "social media"'),
      done("s1"),
      step("s2", "get_task", "otterflo", "Get task", { input: { id: "MKT-1" } }),
      done("s2"),
      step("r1", "read", "sandbox", "Read brand.md", { paths: ["/Marketing/brand.md"] }),
      done("r1"),
      step("r2", "read", "sandbox", "Read table.md", { paths: ["/Marketing/table.md"] }),
      done("r2"),
      ...[0, 1, 2].flatMap((index): Raw[] => [step(`w${index}`, "websearch", "sandbox", `Search the web for "q${index}"`), done(`w${index}`)]),
      ...[0, 1, 2, 3].flatMap((index): Raw[] => [step(`f${index}`, "webfetch", "sandbox", `Fetch acme.example`), done(`f${index}`)]),
      step("s5", "write_file", "otterflo", "Save /Marketing/table.md"),
      done("s5", "Saved version 4"),
      step("s6", "update_task", "otterflo", "Update task", { input: { id: "MKT-1", status: "in_review" } }),
      done("s6"),
      says("Done."),
    ]);
    expect(summaryOf(lines(runPieces(state))[0]!)).toBe(
      "Opened MKT-1, read 2 files, searched the web 3 times, read 4 pages, saved table.md and moved MKT-1 to In review",
    );
  });
});

describe("thinking", () => {
  it("opens the line with Thinking while it streams, then says how long it thought, from the events' times", () => {
    const thinking = stateOf([
      started,
      ["thought.delta", { text: "MKT-1 wants 10 videos. ", at: new Date(T0 + 1000).toISOString() }],
      ["thought.delta", { text: "Read both, then search.", at: new Date(T0 + 3000).toISOString() }],
    ]);
    const [live] = lines(runPieces(thinking));
    expect(live!.items[0]).toMatchObject({ kind: "thought", thought: { text: "MKT-1 wants 10 videos. Read both, then search.", done: false } });
    expect(liveOf(live!)).toBe("Thinking");

    const after = stateOf([
      started,
      ["thought.delta", { text: "MKT-1 wants 10 videos.", at: new Date(T0 + 1000).toISOString() }],
      ["thought.delta", { text: " Read both.", at: new Date(T0 + 3000).toISOString() }],
      ["step.started", { stepId: "s1", tool: { name: "read_file", server: "otterflo" }, title: "Read /Marketing/brand.md", at: new Date(T0 + 5000).toISOString() }],
    ]);
    const item = lines(runPieces(after))[0]!.items[0]!;
    expect(item.kind === "thought" && thoughtLabel(item.thought)).toBe("Thought for 4s");
    expect(liveOf(lines(runPieces(after))[0]!)).toBe("Reading brand.md");
  });

  it("says Thought alone when its times are too close to tell, and longer thinking in minutes", () => {
    expect(thoughtLabel({ done: true, startedAt: T0, endedAt: T0 + 200 })).toBe("Thought");
    expect(thoughtLabel({ done: true, startedAt: null, endedAt: null })).toBe("Thought");
    expect(thoughtLabel({ done: true, startedAt: T0, endedAt: T0 + 72_000 })).toBe("Thought for 1m 12s");
  });
});

describe("the plan line", () => {
  const entries = [
    { content: "Find the task and its table", status: "completed" },
    { content: "Read the brand voice", status: "completed" },
    { content: "Find 10 videos and check each link", status: "in_progress" },
    { content: "Fill the table", status: "pending" },
  ];

  it("keeps the whole plan each time, and says how far along it is and what is in progress", () => {
    const state = stateOf([started, ["plan.updated", { entries: [{ content: "Find the task", status: "in_progress" }] }], ["plan.updated", { entries }]]);
    expect(state.plan).toHaveLength(4);
    expect(planSummary(state.plan!)).toEqual({ done: 2, total: 4, current: "Find 10 videos and check each link" });
    expect(planSummary(entries.map((entry) => ({ ...entry, status: "completed" as const })))).toMatchObject({ done: 4, current: "All done" });
  });

  it("shows no plan before one, nor one hidden from the reader, and gives plan steps no row", () => {
    expect(stateOf([started]).plan).toBeNull();
    expect(stateOf([started, ["plan.updated", { entries }], ["plan.updated", { hidden: true, sources: ["Finance"] }]]).plan).toBeNull();
    const state = stateOf([started, step("p1", "TodoWrite", "agent", "TodoWrite"), done("p1"), step("s1", "read_file", "otterflo", "Read /Marketing/brand.md")]);
    expect(lines(runPieces(state))[0]).toMatchObject({ stepCount: 1 });
  });
});

describe("hidden steps", () => {
  it("names only where a hidden step worked, live and folded, never what it did", () => {
    const live = stateOf([
      started,
      ["step.started", { stepId: "h1", hidden: true, source: "Customer data" }],
      ["step.finished", { stepId: "h1", status: "ok", hidden: true, source: "Customer data" }],
      ["step.started", { stepId: "h2", hidden: true, source: "Customer data" }],
    ]);
    const [line] = lines(runPieces(live));
    expect(liveOf(line!)).toBe("Working in Customer data");
    const folded = stateOf([
      started,
      step("s1", "read_file", "otterflo", "Read /Marketing/brand.md"),
      done("s1"),
      ["step.started", { stepId: "h1", hidden: true, source: "Customer data" }],
      ["step.finished", { stepId: "h1", status: "ok", hidden: true, source: "Customer data" }],
      ["step.started", { stepId: "h2", hidden: true, source: "Customer data" }],
      ["step.finished", { stepId: "h2", status: "ok", hidden: true, source: "Customer data" }],
      ["message.completed", { messageId: "m-1", hidden: true, sources: ["Customer data"] }],
    ]);
    const [closed] = lines(runPieces(folded));
    expect(summaryOf(closed!)).toBe("Read brand.md and 2 steps in Customer data");
    expect(closed!.items.map((item) => item.kind)).toEqual(["step", "hidden"]);
  });

  it("keeps a step that turns hidden when it ends from saying what it did", () => {
    const state = stateOf([
      started,
      step("s1", "read_file", "otterflo", "Read /Finance/payroll.md", { paths: ["/Finance/payroll.md"] }),
      ["step.finished", { stepId: "s1", status: "ok", hidden: true, source: "Finance" }],
      says("Done."),
    ]);
    const [line] = lines(runPieces(state));
    expect(summaryOf(line!)).toBe("A step in Finance");
    expect(JSON.stringify(line)).not.toContain("payroll");
  });

  it("hides thinking where the agent's words would be: that it thought, never what", () => {
    const state = stateOf([started, ["thought.delta", { hidden: true, sources: ["Finance"] }], step("s1", "read_file", "otterflo", "Read /Marketing/brand.md")]);
    const thought = lines(runPieces(state))[0]!.items[0]!;
    expect(thought).toMatchObject({ kind: "thought", thought: { text: "", hidden: ["Finance"], done: true } });
  });
});

describe("the new events", () => {
  it("reads thinking, the plan, a step's paths and input, and when an event happened", () => {
    expect(parseRunEvent("thought.delta", { seq: 1, text: "Hmm." })).toEqual({ type: "thought.delta", seq: 1, text: "Hmm." });
    expect(parseRunEvent("thought.delta", { seq: 2, hidden: true, sources: ["Finance"] })).toEqual({ type: "thought.delta", seq: 2, text: "", hidden: ["Finance"] });
    expect(parseRunEvent("plan.updated", { seq: 3, entries: [{ content: " Read ", status: "in_progress" }, { content: "", status: "pending" }, { content: "Odd", status: "maybe" }] })).toEqual({
      type: "plan.updated",
      seq: 3,
      entries: [
        { content: "Read", status: "in_progress" },
        { content: "Odd", status: "pending" },
      ],
    });
    expect(parseRunEvent("plan.updated", { seq: 4 })).toBeNull();
    expect(
      parseRunEvent("step.started", { seq: 5, stepId: "s1", tool: { name: "read", server: "sandbox" }, title: "Read a.md", paths: ["/Marketing/a.md", "relative.md", "/Marketing/a.md"], input: { file_path: "/w/a.md" } }),
    ).toMatchObject({ paths: ["/Marketing/a.md"], input: { file_path: "/w/a.md" } });
    expect(parseRunEvent("step.started", { seq: 6, stepId: "s2", tool: { name: "read", server: "sandbox" }, title: "Read" })).not.toHaveProperty("paths");
    expect(parseRunEvent("step.finished", { seq: 7, stepId: "s1", status: "ok", summary: "", paths: ["/Marketing/b.md"] })).toMatchObject({ paths: ["/Marketing/b.md"] });
    expect(parseRunEvent("run.started", { seq: 8, run: null, at: "2026-12-03T10:00:04.000Z" })).toMatchObject({ at: T0 + 4000 });
  });
});

describe("the run's status line", () => {
  const base = { runId: "run-1", startedAt: "2026-12-03T10:00:00.000Z", finishedAt: null, now: T0 + 42_000, costCents: 4, planText: null };
  const word = workingWord("run-1");

  it("says how long it has worked and what it cost, live and once it ended", () => {
    // While it works, the run's otter word, which screen readers hear as "Working".
    expect(runStatusLine({ ...base, active: true })).toEqual({ text: `${word} for 42s · $0.04`, tone: "working", spoken: "Working for 42s · $0.04" });
    expect(runStatusLine({ ...base, active: false, finishedAt: "2026-12-03T10:01:12.000Z", costCents: 6 })).toEqual({ text: "Worked for 1m 12s · $0.06", tone: "ended" });
    expect(runStatusLine({ ...base, active: true, costCents: null }).text).toBe(`${word} for 42s`);
    expect(runStatusLine({ ...base, active: true, startedAt: null, costCents: null })).toEqual({ text: word, tone: "working", spoken: "Working" });
  });

  it("says the person's own Claude plan instead of a cost", () => {
    const onPlan = run({
      agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" },
      location: { where: "runner:r1", kind: "server", name: "Acme build server", billing: { model: "plan", compute: "own" } },
    } as Partial<Run>);
    expect(planText(onPlan)).toBe("Your Claude plan");
    expect(planText(run({ sandbox: { kind: "mac", runnerId: "mac-1", name: "Alex's MacBook Pro" }, agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" } }))).toBe(
      "Your Claude plan",
    );
    expect(planText(run())).toBeNull();
    expect(runStatusLine({ ...base, active: true, planText: planText(onPlan) }).text).toBe(`${word} for 42s · Your Claude plan`);
  });

  it("says whom it waits for, in amber, while a card waits", () => {
    expect(runStatusLine({ ...base, active: true, waiting: { mine: true, who: "Alex", title: "Save plan.md" } })).toEqual({
      text: "Waiting for you · Save plan.md",
      tone: "waiting",
    });
  });
});

describe("an Auto run's routed models", () => {
  const routed = (id: string, thinking: string | null): Raw => ["model.routed", { model: { provider: "anthropic", id }, thinking }];
  const auto: Raw = ["run.started", { run: run({ auto: true, effort: "high" }) }];

  it("says each model it moved to as a quiet line, before the work done there", () => {
    const state = stateOf([
      auto,
      routed("claude-haiku-5-5", "low"),
      step("s1", "read_file", "otterflo", "Read /Marketing/brand.md"),
      done("s1"),
      says("Read it."),
      routed("claude-opus-5-5", "high"),
      step("s2", "write_file", "otterflo", "Save /Marketing/plan.md"),
      done("s2"),
      says("Saved the plan."),
      finished,
    ]);
    const pieces = runPieces(state);
    expect(pieces.map((piece) => piece.kind)).toEqual(["routed", "work", "text", "routed", "work", "text"]);
    expect(pieces.flatMap((piece) => (piece.kind === "routed" ? [piece.text] : []))).toEqual([
      "Auto → claude-haiku-5-5 · low",
      "Auto → claude-opus-5-5 · high",
    ]);
  });

  it("keeps the live line while the run has only said its model", () => {
    const pieces = runPieces(stateOf([auto, routed("claude-sonnet-5-5", "medium")]));
    expect(pieces.map((piece) => piece.kind)).toEqual(["routed", "work"]);
    expect(lines(pieces)[0]).toMatchObject({ live: true, stepCount: 0 });
  });

  it("shows nothing for a run that isn't on Auto, and reads a routed event once", () => {
    expect(runPieces(stateOf([started, routed("claude-sonnet-5-5", null), says("Hi.")])).map((piece) => piece.kind)).toEqual(["text"]);
    const event = parseRunEvent("model.routed", { seq: 3, model: { provider: "openai", id: "gpt-6.2-sol" }, thinking: "xhigh" });
    expect(event).toEqual({ type: "model.routed", seq: 3, routed: { model: { provider: "openai", id: "gpt-6.2-sol" }, thinking: "xhigh" } });
    expect(parseRunEvent("model.routed", { seq: 4, model: null })).toBeNull();
  });
});

describe("a script's calls (the built-in agent's code mode)", () => {
  it("folds them under the script's step: the live line says the call it is on, the closed line what they did", () => {
    const script = step("c1", "codemode", "agent", "Run a script");
    const calls = [
      step("c1/1", "read_file", "otterflo", "Read /Sales/q4.md", { parentStepId: "c1" }),
      step("c1/2", "read", "sandbox", "Read sales.csv", { parentStepId: "c1", input: { path: "/workspace/Sales/sales.csv" } }),
    ];
    const live = stateOf([started, script, calls[0]!, done("c1/1"), calls[1]!]);
    const [line] = lines(runPieces(live));
    expect(line!.items).toHaveLength(1);
    const item = line!.items[0]!;
    expect(item.kind === "step" ? [item.step.stepId, item.children?.map((call) => call.stepId)] : null).toEqual(["c1", ["c1/1", "c1/2"]]);
    expect(line!.stepCount).toBe(3);
    // One live line: the call the script is on.
    expect(liveOf(line!)).toBe("Reading sales.csv");
    const ended = stateOf([started, script, calls[0]!, done("c1/1"), calls[1]!, done("c1/2"), done("c1", "Script completed"), says("Both read.")]);
    const [closed] = lines(runPieces(ended));
    expect(summaryOf(closed!)).toBe("Ran a script and read 2 files");
  });

  it("never folds calls under a script hidden from the reader, nor a hidden call under a visible script", () => {
    // The script worked in a folder the reader can't open; two of its calls are ones they can see.
    const hiddenScript: Raw = ["step.started", { stepId: "c1", hidden: true, source: "Finance" }];
    const calls = [step("c1/1", "read_file", "otterflo", "Read /Sales/q4.md", { parentStepId: "c1" }), step("c1/2", "read_file", "otterflo", "Read /Sales/q3.md", { parentStepId: "c1" })];
    const state = stateOf([started, hiddenScript, calls[0]!, done("c1/1"), calls[1]!, done("c1/2"), ["step.finished", { stepId: "c1", status: "ok", hidden: true, source: "Finance" }], says("Read them.")]);
    const [line] = lines(runPieces(state));
    expect(line!.items.map((item) => [item.kind, item.kind === "group" ? item.steps.map((s) => s.stepId) : item.kind === "hidden" ? item.steps.map((s) => s.stepId) : item.kind === "step" ? item.step.stepId : null])).toEqual([
      ["hidden", ["c1"]],
      ["group", ["c1/1", "c1/2"]],
    ]);
    expect(line!.stepCount).toBe(3);
    // A visible script keeps its visible calls, and its hidden one stands on its own.
    const script = step("c2", "codemode", "agent", "Run a script");
    const mixed = stateOf([
      started,
      script,
      step("c2/1", "read_file", "otterflo", "Read /Sales/q4.md", { parentStepId: "c2" }),
      done("c2/1"),
      ["step.started", { stepId: "c2/2", hidden: true, source: "Finance" }],
      ["step.finished", { stepId: "c2/2", status: "ok", hidden: true, source: "Finance" }],
      done("c2", "Script completed"),
      says("Done."),
    ]);
    const [closed] = lines(runPieces(mixed));
    expect(closed!.items.map((item) => item.kind)).toEqual(["step", "hidden"]);
    const first = closed!.items[0]!;
    expect(first.kind === "step" ? first.children?.map((call) => call.stepId) : null).toEqual(["c2/1"]);
    expect(closed!.stepCount).toBe(3);
  });

  it("keeps a call whose script the run doesn't have as a step of its own", () => {
    const state = stateOf([started, step("x/1", "read_file", "otterflo", "Read /Sales/q4.md", { parentStepId: "x" }), done("x/1"), says("Read it.")]);
    const [line] = lines(runPieces(state));
    expect(line!.items.map((item) => item.kind)).toEqual(["step"]);
    expect(summaryOf(line!)).toBe("Read q4.md");
  });
});

describe("a finished run's folded line (First Light)", () => {
  it("says how long it worked in words", () => {
    expect(longDuration(1_000)).toBe("1 second");
    expect(longDuration(42_000)).toBe("42 seconds");
    expect(longDuration(60_000)).toBe("1 minute");
    expect(longDuration(150_000)).toBe("3 minutes");
    expect(longDuration(3_600_000)).toBe("1 hour");
    expect(longDuration(3_900_000)).toBe("1 hour 5 minutes");
    expect(longDuration(7_260_000)).toBe("2 hours 1 minute");
  });

  it("is 'Worked for …', with another agent's name first, and 'Worked' when the times aren't known", () => {
    const times = { startedAt: "2026-12-12T10:00:00Z", finishedAt: "2026-12-12T10:00:42Z" };
    expect(workedLine(times)).toBe("Worked for 42 seconds");
    expect(workedLine({ ...times, agentName: "Claude Code" })).toBe("Claude Code worked for 42 seconds");
    expect(workedLine({ startedAt: null, finishedAt: times.finishedAt })).toBe("Worked");
  });
});
