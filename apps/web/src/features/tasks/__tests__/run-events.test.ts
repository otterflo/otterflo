import { describe, expect, it } from "vitest";
import { applyRunEvent, emptyRunView, furthestStatus, type RunView } from "../run-events";
import { diffRows, toggleChecklistLine } from "../text-helpers";

function play(events: Array<[string, Record<string, unknown>]>, from: RunView = emptyRunView): RunView {
  return events.reduce((view, [type, data]) => applyRunEvent(view, type, data), from);
}

const approval = {
  id: "ap-1",
  runId: "run-1",
  tool: "write_file",
  title: "Save faq.md",
  details: "Otterflo wants to save /Marketing/faq.md.",
  input: {},
  requestedFor: { userId: "u_alex", name: "Alex Morgan" },
  createdAt: "2026-11-22T09:00:00.000Z",
  status: "pending",
  expiresAt: null,
};

describe("a run's events", () => {
  it("follows a run from start to a finish waiting for review", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["step.started", { seq: 2, stepId: "s1", tool: { name: "read_file", server: "otterflo" }, title: "Read brief.md" }],
      ["step.finished", { seq: 3, stepId: "s1", status: "ok", summary: "Read it" }],
      ["message.delta", { seq: 4, text: "Writing " }],
      ["message.delta", { seq: 5, text: "the FAQ" }],
      ["approval.requested", { seq: 6, approval }],
    ]);
    expect(view.status).toBe("waiting_approval");
    expect(view.steps).toEqual([{ stepId: "s1", title: "Read brief.md", tool: { name: "read_file", server: "otterflo" }, status: "ok", summary: "Read it" }]);
    expect(view.streaming).toBe("Writing the FAQ");
    expect(view.approvals.map((item) => [item.id, item.resolved])).toEqual([["ap-1", null]]);

    const done = play(
      [
        ["approval.resolved", { seq: 7, approvalId: "ap-1", status: "allowed", decision: "allow_once", by: { name: "Alex Morgan" } }],
        ["message.completed", { seq: 8, text: "All done." }],
        ["run.finished", { seq: 9, status: "finished", summary: "Wrote the FAQ.", changedFiles: ["/Marketing/faq.md"], conflicts: [] }],
      ],
      view,
    );
    expect(done).toMatchObject({
      status: "finished",
      ended: true,
      summary: "Wrote the FAQ.",
      lastMessage: "All done.",
      changedFiles: ["/Marketing/faq.md"],
    });
    expect(done.approvals[0]?.resolved).toEqual({ status: "allowed", decision: "allow_once" });
  });

  it("ignores events it already has when the stream replays", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["step.started", { seq: 2, stepId: "s1", title: "Read brief.md" }],
    ]);
    expect(applyRunEvent(view, "step.started", { seq: 2, stepId: "s1", title: "Read brief.md" })).toBe(view);
  });

  it("keeps the error of a failed run and closes its open approvals", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["approval.requested", { seq: 2, approval }],
      ["run.failed", { seq: 3, error: "There is no Anthropic key for this workspace." }],
    ]);
    expect(view).toMatchObject({ status: "failed", ended: true, error: "There is no Anthropic key for this workspace." });
    expect(view.approvals[0]?.resolved?.status).toBe("canceled");
  });

  it("says who stopped a run, then ends it as stopped", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["run.stopped", { seq: 2, by: { userId: "u_dana", name: "Dana Brooks" } }],
      ["run.finished", { seq: 3, status: "stopped", summary: "Stopped by Dana.", changedFiles: [], conflicts: [] }],
    ]);
    expect(view).toMatchObject({ status: "stopped", stoppedBy: "Dana Brooks", ended: true });
  });

  it("keeps a stopped run stopped when the stop ends it with run.failed, with the error", () => {
    // Stopping a coding agent aborts its harness, which can end the run with run.failed.
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["run.stopped", { seq: 2, by: { userId: "u_dana", name: "Dana Brooks" } }],
      ["run.failed", { seq: 3, error: "The agent stopped before it finished.", changedFiles: ["/Marketing/faq.md"] }],
    ]);
    expect(view).toMatchObject({
      status: "stopped",
      ended: true,
      stoppedBy: "Dana Brooks",
      error: "The agent stopped before it finished.",
      changedFiles: ["/Marketing/faq.md"],
    });
  });

  it("keeps a stopped run stopped when the agent finished as the stop came", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["run.stopped", { seq: 2, by: { userId: "u_dana", name: "Dana Brooks" } }],
      ["run.finished", { seq: 3, status: "finished", summary: "Wrote the FAQ.", changedFiles: [], conflicts: [] }],
    ]);
    expect(view).toMatchObject({ status: "stopped", ended: true, summary: "Wrote the FAQ." });
  });

  it("fails a run nobody stopped", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["run.failed", { seq: 2, error: "There is no Anthropic key for this workspace." }],
    ]);
    expect(view.status).toBe("failed");
  });

  it("keeps a stopped run stopped and a canceled card closed", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["run.stopped", { seq: 2, by: { userId: "u_dana", name: "Dana Brooks" } }],
      ["approval.requested", { seq: 3, approval: { ...approval, status: "canceled" } }],
    ]);
    expect(view.status).toBe("stopped");
    expect(view.approvals[0]?.resolved).not.toBeNull();
  });

  it("never moves a stopped run back to working, whatever comes before run.finished", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["approval.requested", { seq: 2, approval }],
      ["run.stopped", { seq: 3, by: { userId: "u_dana", name: "Dana Brooks" } }],
      ["run.started", { seq: 4, run: { id: "run-1" } }],
      ["message.delta", { seq: 5, text: "Still writing" }],
      ["step.started", { seq: 6, stepId: "s2", title: "Save faq.md" }],
      ["approval.requested", { seq: 7, approval: { ...approval, id: "ap-2" } }],
      ["approval.resolved", { seq: 8, approvalId: "ap-1", status: "expired", decision: null }],
    ]);
    expect(view.status).toBe("stopped");
    expect(view.ended).toBe(false);
    // The card open when the run stopped, and one asked for afterwards, can't be answered.
    expect(view.approvals.map((card) => [card.id, card.resolved?.status])).toEqual([
      ["ap-1", "expired"],
      ["ap-2", "canceled"],
    ]);
  });

  it("waits for an answer only while a card is pending", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["approval.requested", { seq: 2, approval: { ...approval, status: "allowed", decision: "allow_once" } }],
    ]);
    expect(view.status).toBe("running");
    expect(view.approvals[0]?.resolved).toEqual({ status: "allowed", decision: "allow_once" });

    const waiting = play([["approval.requested", { seq: 3, approval: { ...approval, id: "ap-2" } }]], view);
    expect(waiting.status).toBe("waiting_approval");
    const answered = play([["approval.resolved", { seq: 4, approvalId: "ap-2", status: "denied", decision: "deny" }]], waiting);
    expect(answered.status).toBe("running");
  });

  it("closes the cards of a run once it stops, before its last event", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["approval.requested", { seq: 2, approval }],
      ["run.stopped", { seq: 3, by: { userId: "u_dana", name: "Dana Brooks" } }],
    ]);
    expect(view).toMatchObject({ status: "stopped", ended: false, stoppedBy: "Dana Brooks" });
    expect(view.approvals[0]?.resolved).toEqual({ status: "canceled", decision: null });
  });

  it("shows the stored status when it is further along than the events", () => {
    expect(furthestStatus("running", "stopped")).toBe("stopped");
    expect(furthestStatus("waiting_approval", "running")).toBe("waiting_approval");
    expect(furthestStatus("stopped", "running")).toBe("stopped");
    expect(furthestStatus(null, "queued")).toBe("queued");
  });

  it("shows a run the API keeps stopped as stopped, whatever its last event said", () => {
    expect(furthestStatus("failed", "stopped")).toBe("stopped");
    expect(furthestStatus("finished", "stopped")).toBe("stopped");
    expect(furthestStatus("stopped", "failed")).toBe("stopped");
    expect(furthestStatus("failed", "finished")).toBe("failed");
  });

  it("doesn't wait on a card asked for after the run ended", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["run.finished", { seq: 2, status: "finished", summary: "Done.", changedFiles: [], conflicts: [] }],
      ["approval.requested", { seq: 3, approval }],
    ]);
    expect(view.status).toBe("finished");
    expect(view.approvals[0]?.resolved?.status).toBe("canceled");
  });

  it("follows the agent's thinking and its plan, as a chat does", () => {
    const thinking = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["thought.delta", { seq: 2, text: "Read the brief first." }],
      ["plan.updated", { seq: 3, entries: [{ content: "Read the brief", status: "in_progress" }, { content: "Write the FAQ", status: "pending" }] }],
    ]);
    expect(thinking).toMatchObject({ status: "running", thinking: true });
    expect(thinking.plan).toEqual([
      { content: "Read the brief", status: "in_progress" },
      { content: "Write the FAQ", status: "pending" },
    ]);
    // Doing something else ends the thinking; the plan stays until the next one.
    const acting = play([["step.started", { seq: 4, stepId: "s1", tool: { name: "read", server: "sandbox" }, title: "Read brief.md", paths: ["/Marketing/brief.md"] }]], thinking);
    expect(acting).toMatchObject({ thinking: false, plan: thinking.plan });
    expect(acting.steps[0]).toMatchObject({ paths: ["/Marketing/brief.md"] });
    // A plan hidden from the reader shows none.
    expect(play([["plan.updated", { seq: 5, hidden: true, sources: ["Finance"] }]], acting).plan).toBeNull();
  });
});

describe("task text", () => {
  it("ticks and clears checklist lines", () => {
    const text = "Emails:\n\n- [ ] Announcement\n- [x] Reminder\n* [ ] Last call";
    expect(toggleChecklistLine(text, 3)).toBe("Emails:\n\n- [x] Announcement\n- [x] Reminder\n* [ ] Last call");
    expect(toggleChecklistLine(text, 4)).toBe("Emails:\n\n- [ ] Announcement\n- [ ] Reminder\n* [ ] Last call");
    // A line that isn't a checklist item stays as it is.
    expect(toggleChecklistLine(text, 1)).toBe(text);
  });

  it("shows changed lines with a line of context and folds the rest", () => {
    const before = "# FAQ\n\n## Seats\n\nSeats are billed monthly.\n\n## Support\n\nEmail us.\n";
    const after = "# FAQ\n\n## Seats\n\nSeats are billed monthly or yearly.\n\n## Support\n\nEmail us.\n";
    expect(diffRows(before, after)).toEqual([
      { kind: "same", text: "" },
      { kind: "removed", text: "Seats are billed monthly." },
      { kind: "added", text: "Seats are billed monthly or yearly." },
      { kind: "same", text: "" },
    ]);
    expect(diffRows("", "One\nTwo\n")).toEqual([
      { kind: "added", text: "One" },
      { kind: "added", text: "Two" },
    ]);
  });
});

describe("a task run's parts drawn from someone's own account (contracts/plugins.md, \"Task runs\")", () => {
  it("shows a hidden step by its place and a hidden card by what hides it, never what they hold", () => {
    const view = play([
      ["run.started", { seq: 1, run: { id: "run-1" } }],
      ["step.started", { seq: 2, stepId: "g1", hidden: true, plugin: "sam@acme.example" }],
      ["step.finished", { seq: 3, stepId: "g1", status: "ok", hidden: true, plugin: "sam@acme.example" }],
      ["step.started", { seq: 4, stepId: "g2", hidden: true, unplaced: true }],
      [
        "approval.requested",
        {
          seq: 5,
          approval: { id: "ap-2", runId: "run-1", requestedFor: { userId: "u_sam", name: "Sam Taylor" }, status: "pending", hidden: true, sources: [], dataSources: [], plugins: ["sam@acme.example"] },
        },
      ],
      ["message.completed", { seq: 6, hidden: true, sources: [], dataSources: [], plugins: ["sam@acme.example"] }],
    ]);
    expect(view.steps.map((step) => [step.title, step.status, step.summary])).toEqual([
      ["A step in sam@acme.example", "ok", null],
      ["A step Otterflo couldn't place", "running", null],
    ]);
    expect(view.approvals[0]).toMatchObject({ id: "ap-2", title: "Use sam@acme.example", details: "", resolved: null });
    expect(view.status).toBe("waiting_approval");
    expect(view.lastMessage).toBeNull();
    const ended = play([["run.finished", { seq: 7, status: "finished", summary: null, hidden: true, plugins: ["sam@acme.example"], changedFiles: [] }]], view);
    expect(ended.summary).toBeNull();
  });
});
