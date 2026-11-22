import { describe, expect, it } from "vitest";
import { applyRunEvent, emptyRunView, type RunView } from "../run-events";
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
  requestedFor: { userId: "u_priya", name: "Priya Shah" },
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
        ["approval.resolved", { seq: 7, approvalId: "ap-1", status: "allowed", decision: "allow_once", by: { name: "Priya Shah" } }],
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
      ["run.stopped", { seq: 2, by: { userId: "u_dana", name: "Dana Ortiz" } }],
      ["run.finished", { seq: 3, status: "stopped", summary: "Stopped by Dana.", changedFiles: [], conflicts: [] }],
    ]);
    expect(view).toMatchObject({ status: "stopped", stoppedBy: "Dana Ortiz", ended: true });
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
