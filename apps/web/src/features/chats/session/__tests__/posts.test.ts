import { describe, expect, it } from "vitest";
import tools from "../../../../../../../packages/agent-registry/tools.json";
import type { Message } from "@/lib/api/types";
import { applyRunEvents, emptyRunState, type RunState } from "../../run-state";
import type { Approval, Run, RunEvent } from "../../run-types";
import { endLine, isPostsRun, postMayHaveLanded, runCostLine, runSteps, sessionLog, sessionSummary, statusLine, statusTone, stepCounts, stepKind } from "../posts";

const alex = { userId: "u_alex", name: "Alex Morgan" };
const sam = { userId: "u_sam", name: "Sam Taylor" };

function run(partial: Partial<Run> & { posts?: boolean } = {}): Run {
  return {
    id: "run-1",
    workspaceId: "ws",
    kind: "chat",
    chatId: "chat-1",
    taskId: null,
    agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" },
    model: { provider: "anthropic", id: "claude-opus-5-5" },
    startedBy: alex,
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
    createdAt: "2026-11-23T09:00:00.000Z",
    startedAt: "2026-11-23T09:00:00.000Z",
    finishedAt: null,
    ...partial,
  } as Run;
}

function message(partial: Partial<Message> = {}): Message {
  return {
    id: "m-1",
    chatId: "chat-1",
    role: "assistant",
    content: "Done.",
    attachments: [],
    author: { userId: alex.userId, agent: { id: "otterflo", name: "Otterflo" }, name: alex.name },
    runId: "run-1",
    createdAt: "2026-11-23T09:01:00.000Z",
    ...partial,
  };
}

const step = (seq: number, stepId: string, name: string, title: string, extra: Partial<Extract<RunEvent, { type: "step.started" }>> = {}): RunEvent => ({
  type: "step.started",
  seq,
  stepId,
  tool: { name, server: "otterflo" },
  title,
  ...extra,
});
const done = (seq: number, stepId: string, summary = "Done"): RunEvent => ({ type: "step.finished", seq, stepId, status: "ok", summary });

function state(events: RunEvent[], partial: Partial<RunState> = {}): RunState {
  return { ...applyRunEvents(emptyRunState("run-1"), [{ type: "run.started", seq: 1, run: run({ posts: true }) }, ...events]), ...partial };
}

describe("posts and the session", () => {
  it("knows a run with posts by the run, or by its posts", () => {
    expect(isPostsRun(run({ posts: true }), [])).toBe(true);
    expect(isPostsRun(run(), [])).toBe(false);
    expect(isPostsRun(null, [message({ source: "post" })])).toBe(true);
    expect(isPostsRun(null, [message({ source: "final_answer" })])).toBe(true);
    // Older messages and older servers: the old way.
    expect(isPostsRun(null, [message({ source: "legacy" })])).toBe(false);
    expect(isPostsRun(null, [message()])).toBe(false);
  });

  it("counts what a run did for the folded bar, leaving out hidden steps and its posts", () => {
    const current = state([
      step(2, "s1", "read_file", "Read plan.md"),
      step(3, "s2", "query_source", "Query Larkspur"),
      step(4, "s3", "write_file", "Save plan.md"),
      step(5, "s4", "search", 'Search for "churn"'),
      step(6, "s5", "read_file", "Read q4.md"),
      step(7, "s6", "post_message", "Post a message"),
      { type: "step.started", seq: 8, stepId: "s7", tool: { name: "", server: "" }, title: "", hidden: "Finance" },
      step(9, "s8", "Bash", "npm test", { tool: { name: "Bash", server: "sandbox" } }),
    ]);
    expect(runSteps(current)).toHaveLength(8);
    expect(stepCounts(runSteps(current)).map((count) => count.label)).toEqual(["2 reads", "1 query", "1 edit", "1 search", "1 command"]);
    expect(stepKind({ tool: { name: "post_message", server: "otterflo" } })).toBe("post");
    expect(stepKind({ tool: { name: "summarize", server: "slack" } })).toBe("other");
    // contracts/web-tools.md: the web tools on the MCP server count with the agents' own web steps.
    expect([stepKind({ tool: { name: "web_search", server: "otterflo" } }), stepKind({ tool: { name: "web_fetch", server: "otterflo" } })]).toEqual(["web", "web"]);
    // The workspace map's tools read (contracts/workspace-map.md).
    expect(stepKind({ tool: { name: "workspace_map", server: "otterflo" } })).toBe("read");
    expect(stepKind({ tool: { name: "describe_folder", server: "otterflo" } })).toBe("read");
    // The document tools (contracts/documents.md): reading reads, converting saves a file.
    expect(stepKind({ tool: { name: "read_document", server: "otterflo" } })).toBe("read");
    expect(stepKind({ tool: { name: "convert_document", server: "otterflo" } })).toBe("edit");
    // A chat's secret card (contracts/secrets.md) counts as nothing in the folded bar.
    expect(stepKind({ tool: { name: "use_secret", server: "sandbox" } })).toBe("other");
    // Every sandbox tool the runner and the Mac app name an agent's call by (packages/agent-registry/tools.json).
    const counted: Record<string, string> = { shell: "command", edit: "edit", write: "edit", patch: "edit", read: "read", glob: "search", grep: "search", webfetch: "web", websearch: "web", skill: "read" };
    expect([...new Set(Object.values(tools.sandbox.toolNames))].sort()).toEqual(Object.keys(counted).sort());
    for (const [tool, kind] of Object.entries(counted)) expect(stepKind({ tool: { name: tool, server: "sandbox" } }), tool).toBe(kind);
  });

  it("says what the run is doing while it works, and nothing once it ended", () => {
    const working = state([step(2, "s1", "read_file", "Read plan.md"), done(3, "s1"), step(4, "s2", "read_file", "Read q4.md")]);
    expect(statusLine(working, "Otterflo", alex.userId)).toBe("Otterflo is working: reading q4.md · 2 steps");
    const posting = state([step(2, "s1", "post_message", "Post a message")]);
    expect(statusLine(posting, "Otterflo", alex.userId)).toBe("Otterflo is working: posting · 1 step");
    const hidden = state([{ type: "step.started", seq: 2, stepId: "s1", tool: { name: "", server: "" }, title: "", hidden: "Finance" }]);
    expect(statusLine(hidden, "Otterflo", sam.userId)).toBe("Otterflo is working: working in Finance · 1 step");
    expect(statusLine(state([]), "Otterflo", alex.userId)).toBe("Otterflo is working");
    expect(statusLine(applyRunEvents(emptyRunState("run-1"), []), "Otterflo", alex.userId)).toBeNull();
    const queued = { ...emptyRunState("run-1"), status: "queued" as const };
    expect(statusLine(queued, "Codex", alex.userId)).toBe("Queued, waiting for Codex to start");
    const card: Approval = {
      id: "ap-1",
      runId: "run-1",
      tool: "write_file",
      title: "Save plan.md",
      details: "",
      input: {},
      requestedFor: alex,
      createdAt: "",
      status: "pending",
      decision: null,
      message: null,
      decidedAt: null,
      expiresAt: null,
    };
    const waiting = state([step(2, "s1", "write_file", "Save plan.md"), { type: "approval.requested", seq: 3, approval: card }]);
    expect(statusLine(waiting, "Otterflo", alex.userId)).toBe("Otterflo is waiting for your approval");
    expect(statusLine(waiting, "Otterflo", sam.userId)).toBe("Otterflo is waiting for Alex's approval");
    const ended = state([{ type: "run.finished", seq: 2, status: "finished", summary: "Done.", usage: null, changedFiles: [], conflicts: [] }]);
    expect(statusLine(ended, "Otterflo", alex.userId)).toBeNull();

    // The line's look: the moving sea while it works, still moving with amber words while it waits, flat while queued.
    expect(statusTone(working)).toBe("working");
    expect(statusTone(waiting)).toBe("waiting");
    expect(statusTone(queued)).toBe("queued");
    expect(statusTone(ended)).toBeNull();
  });

  it("gives a run that failed or was stopped without posting a short line, not a post", () => {
    const failed = state([{ type: "run.failed", seq: 2, error: "The call to Anthropic failed.", summary: null, usage: null, changedFiles: [], conflicts: [] }]);
    expect(endLine(failed, "Codex", false, alex.userId)).toBe("Codex failed: the call to Anthropic failed");
    expect(endLine(failed, "Codex", true, alex.userId)).toBeNull();
    const budget = state([{ type: "run.finished", seq: 2, status: "stopped", summary: "Stopped: budget spent.", usage: null, changedFiles: [], conflicts: [] }]);
    expect(endLine(budget, "Codex", false, alex.userId)).toBe("Codex stopped: budget spent");
    const byPerson = state([
      { type: "run.stopped", seq: 2, by: sam },
      { type: "run.finished", seq: 3, status: "stopped", summary: "Stopped by Sam Taylor.", usage: null, changedFiles: [], conflicts: [] },
    ]);
    expect(endLine(byPerson, "Codex", false, alex.userId)).toBe("Codex stopped by Sam");
    expect(endLine(byPerson, "Codex", false, sam.userId)).toBe("Codex stopped by you");
    // Hidden from this reader: no error, no summary.
    const hidden = state([{ type: "run.failed", seq: 2, error: null, summary: null, usage: null, changedFiles: [], conflicts: [], hidden: ["Finance"] }]);
    expect(endLine(hidden, "Codex", false, alex.userId)).toBe("Codex failed");
    const silent = state([{ type: "run.finished", seq: 2, status: "finished", summary: "Done.", usage: null, changedFiles: [], conflicts: [] }]);
    expect(endLine(silent, "Codex", false, alex.userId)).toBe("Codex finished without posting");
    expect(endLine(state([]), "Codex", false, alex.userId)).toBeNull();
  });

  it("reads the chat's messages again when a post may have landed", () => {
    const before = state([step(2, "s1", "post_message", "Post a message")]);
    const after = applyRunEvents(before, [done(3, "s1", "Posted")]);
    expect(postMayHaveLanded(before, after)).toBe(true);
    expect(postMayHaveLanded(after, after)).toBe(false);
    const reading = state([step(2, "s1", "read_file", "Read plan.md")]);
    expect(postMayHaveLanded(reading, applyRunEvents(reading, [done(3, "s1")]))).toBe(false);
    // A step hidden from this reader might have been a post.
    const hidden = state([{ type: "step.started", seq: 2, stepId: "s1", tool: { name: "", server: "" }, title: "", hidden: "Finance" }]);
    expect(postMayHaveLanded(hidden, applyRunEvents(hidden, [{ type: "step.finished", seq: 3, stepId: "s1", status: "ok", summary: "" }]))).toBe(true);
  });

  it("puts what the run took and cost in one line", () => {
    const ended = state([{ type: "run.finished", seq: 2, status: "finished", summary: "Done.", usage: { inputTokens: 1, outputTokens: 1, costCents: 62 }, changedFiles: [], conflicts: [] }]);
    ended.run = run({ posts: true, startedAt: "2026-11-23T09:00:00.000Z", finishedAt: "2026-11-23T09:04:00.000Z" });
    expect(runCostLine(ended)).toBe("4 min · $0.62");
    const working = state([]);
    expect(runCostLine(working, Date.parse("2026-11-23T09:00:40.000Z"))).toBe("40 s");
  });

  it("copies the session as plain text, without what is hidden", () => {
    const current = state([
      { type: "message.delta", seq: 2, text: "Reading the plan first." },
      { type: "message.completed", seq: 3, messageId: null, text: "Reading the plan first." },
      step(4, "s1", "read_file", "Read plan.md"),
      done(5, "s1", "Version 3"),
      { type: "step.started", seq: 6, stepId: "s2", tool: { name: "", server: "" }, title: "", hidden: "Finance" },
      { type: "run.finished", seq: 7, status: "finished", summary: "Tidied it.", usage: null, changedFiles: [], conflicts: [] },
    ]);
    expect(sessionLog(current, "Otterflo")).toBe(
      ["Otterflo for Alex Morgan · claude-opus-5-5 · running", "> Reading the plan first.", "- [ok] Read plan.md — Version 3", "- hidden step (used Finance)", "Summary: Tidied it."].join("\n"),
    );
  });

  it("shows the summary under the steps unless it repeats the agent's last note, or is hidden", () => {
    const notes = (...texts: string[]): RunEvent[] =>
      texts.flatMap((text, index) => [
        { type: "message.delta", seq: 2 + index * 3, text },
        { type: "message.completed", seq: 3 + index * 3, messageId: null, text },
        step(4 + index * 3, `s${index}`, "read_file", `Read ${index}.md`),
      ]);
    const finished = (seq: number, summary: string): RunEvent => ({ type: "run.finished", seq, status: "finished", summary, usage: null, changedFiles: [], conflicts: [] });

    // The agent's final message is its summary: once is enough.
    expect(sessionSummary(state([...notes("Let me look.", "All done. I read the notes."), finished(20, "All done. I read the notes.")]))).toBeNull();
    expect(sessionSummary(state([...notes("All done.  "), finished(20, " All done.")]))).toBeNull();
    // A summary of its own, or one with no note at all, shows.
    expect(sessionSummary(state([...notes("Let me look."), finished(20, "Read 1 file.")]))).toBe("Read 1 file.");
    expect(sessionSummary(state([finished(2, "Stopped: the budget is spent.")]))).toBe("Stopped: the budget is spent.");
    // Hidden from this reader, or none.
    expect(sessionSummary({ ...state([...notes("Let me look."), finished(20, "Done.")]), endHidden: ["Finance"] })).toBeNull();
    expect(sessionSummary(state([]))).toBeNull();
  });
});
