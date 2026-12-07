import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunningItemView, RunningMark, RunningPopoverView, runningItemName, runningLabel, type RunningPopoverProps } from "../running-popover";
import { reviewBadge, runningBadge, runningItemKind, runningRows, runningSummary } from "../running";
import { groupReviewFiles, reviewFiles } from "../to-review";
import { loadTree, emptyTree } from "@/lib/tree/tree-state";
import { ALEX, entry, fileNode, SAM } from "./helpers";

const NOW = Date.parse("2026-12-03T10:00:00.000Z");
const noop = () => {};
const popover = (props: Partial<RunningPopoverProps>) =>
  renderToStaticMarkup(
    createElement(RunningPopoverView, {
      rows: [],
      groups: [],
      now: NOW,
      onOpen: noop,
      onStop: noop,
      onKeepAll: noop,
      onRewindAll: noop,
      onOpenFile: noop,
      ...props,
    }),
  );
const rows = (entries: ReturnType<typeof entry>[]) => runningRows(entries, () => null, ALEX.userId);

const FIX = entry();
const TASK = entry({
  id: "run-task",
  kind: "task",
  title: "Draft launch emails",
  target: { taskId: "MKT-12" },
  agent: { id: "claude-code", name: "Claude Code" },
  place: { kind: "mac", name: "Alex's MacBook Pro" },
  currentStep: "Write emails.md",
  startedAt: "2026-12-03T09:54:00.000Z",
  costUsd: 0.74,
});
const WAITING = entry({ id: "run-chat", kind: "chat", title: "Summarize Q4 pipeline", target: { chatId: "c-1" }, status: "waiting_approval", waiting: { kind: "approval", label: "Save summary.md" } });
const ROUTINE = entry({ id: "run-routine", kind: "routine", title: "Monday metrics", target: { routineId: "r-1" }, place: { kind: "server", name: "Acme build server" }, canStop: false, startedBy: SAM });

describe("the Running popover", () => {
  it("says nothing is running, and nothing to review, when that's so", () => {
    const markup = popover({});
    expect(markup).toContain(">Running<");
    expect(markup).toContain("Nothing is running.");
    expect(markup).toContain("Nothing to review.");
    expect(markup).not.toContain("Stop");
    // The sea lies flat and gray.
    expect(markup).toContain('data-state="done"');
    expect(markup).not.toContain('data-state="working"');
  });

  it("lists each working run: what it is, what it does now, where, how long, what it cost, and Stop", () => {
    const markup = popover({ rows: rows([FIX, TASK]) });
    expect(markup).toContain("Fixing Instagram feed ad 4:5");
    expect(markup).toContain("MKT-12");
    expect(markup).toContain("Draft launch emails");
    expect(markup).toContain("Write emails.md");
    expect(markup).toContain("Claude Code · Alex&#x27;s MacBook Pro · 6 min · $0.74");
    expect(markup).toContain("Otterflo · Otterflo cloud");
    expect(markup).toContain('aria-label="Stop Fixing Instagram feed ad 4:5"');
    expect(markup).toContain("2 running");
    expect(markup).not.toContain("Waiting for you");
    // Each working row has its sea.
    expect(markup.match(/data-state="working"/g)).toHaveLength(2);
  });

  it("says when a run waits for the person, with what it asks", () => {
    const markup = popover({ rows: rows([FIX, WAITING]) });
    expect(markup).toContain("Waiting for you");
    expect(markup).toContain("· Save summary.md");
    // It keeps its sea; its words turn amber.
    expect(markup.match(/data-state="working"/g)).toHaveLength(2);
    expect(markup).toMatch(/text-warning[^>]*>(<[^>]+>)*Waiting for you/);
    // The waiting run comes first.
    expect(markup.indexOf("Summarize Q4 pipeline")).toBeLessThan(markup.indexOf("Fixing Instagram feed ad 4:5"));
  });

  it("shows many runs, no Stop where the person may not stop one, and the changes waiting to review", () => {
    const tree = loadTree(emptyTree, {
      full: true,
      cursor: "9",
      removed: [],
      nodes: [
        fileNode("n-1", "/Marketing/emails.md", { ...ALEX, agent: { id: "claude-code", name: "Claude Code" }, runId: "run-done" }),
        fileNode("n-2", "/Marketing/subject lines.md", { ...ALEX, agent: { id: "claude-code", name: "Claude Code" }, runId: "run-done" }),
        fileNode("n-3", "/Sales/pipeline.md", { ...SAM, agent: { id: "claude-code", name: "Claude Code" }, runId: "run-sam" }),
      ],
    });
    const groups = groupReviewFiles(reviewFiles(tree, ALEX.userId, () => null));
    const markup = popover({ rows: rows([WAITING, FIX, TASK, ROUTINE]), groups });
    expect(markup).toContain("4 running · 2 to review");
    expect(markup).toContain("Monday metrics");
    expect(markup).not.toContain('aria-label="Stop Monday metrics"');
    expect(markup).toContain("emails.md");
    expect(markup).toContain("subject lines.md");
    expect(markup).toContain("Keep all");
    expect(markup).toContain("Rewind all");
    // Sam's agent changes wait for Sam.
    expect(markup).not.toContain("pipeline.md");
  });
});

describe("the Running item in the activity bar", () => {
  const mark = (summary: Parameters<typeof RunningMark>[0]["summary"]) => renderToStaticMarkup(createElement(RunningMark, { summary }));

  const badges = (markup: string) => markup.match(/data-slot="[a-z-]*count"/g) ?? [];

  it("isn't there when nothing runs and nothing waits for review: nothing says Running", () => {
    const summary = runningSummary([]);
    expect(runningItemKind(summary)).toBe("hidden");
    expect(mark(summary)).toBe("");
    expect(renderToStaticMarkup(createElement(RunningItemView, { summary }))).toBe("");
    expect(runningLabel(summary)).toBe("Running: Nothing running");
  });

  it("has one badge, the runs at work, and its sea moves while any works", () => {
    const markup = mark(runningSummary(rows([FIX, TASK])));
    expect(markup).toContain('data-state="working"');
    expect(badges(markup)).toEqual(['data-slot="running-count"']);
    expect(markup).toMatch(/data-slot="running-count"[^>]*>2</);
    expect(markup).toContain("bg-primary");
    expect(markup).not.toContain("data-waiting");
  });

  it("turns its one badge amber when a run waits for the person; the review count stays in the popover", () => {
    const summary = runningSummary(rows([WAITING, FIX]), 5);
    const markup = mark(summary);
    expect(badges(markup)).toEqual(['data-slot="running-count"']);
    expect(markup).toMatch(/data-slot="running-count"[^>]*data-waiting=""[^>]*>2</);
    expect(markup).toContain("bg-warning");
    expect(markup).not.toContain(">5<");
    expect(runningLabel(summary)).toBe("Running: 2 running, 1 waits for you");
  });

  it("is Review, with their count and no sea, when only changes wait for review", () => {
    const summary = runningSummary([], 3);
    expect(runningItemKind(summary)).toBe("review");
    const markup = mark(summary);
    expect(badges(markup)).toEqual(['data-slot="review-count"']);
    expect(markup).toMatch(/data-slot="review-count"[^>]*>3</);
    expect(markup).not.toContain("data-state");
    expect(runningItemName(summary)).toBe("Review");
    expect(runningLabel(summary)).toBe("Review: 3 changes to review");
    expect(runningLabel(runningSummary([], 1))).toBe("Review: 1 change to review");
    expect(renderToStaticMarkup(createElement(RunningItemView, { summary }))).toContain(">Review<");
  });

  it("says Running, not Review, while any run works, whatever waits for review", () => {
    const summary = runningSummary(rows([FIX]), 4);
    expect(runningItemKind(summary)).toBe("running");
    expect(runningItemName(summary)).toBe("Running");
    expect(reviewBadge(summary)).toBeNull();
  });
});

describe("the Running item's badge", () => {
  it("counts the runs at work, amber when any waits, nothing when none works", () => {
    expect(runningBadge({ running: 0, waiting: 0 })).toBeNull();
    expect(runningBadge({ running: 3, waiting: 0 })).toEqual({ count: 3, text: "3", waiting: false });
    expect(runningBadge({ running: 2, waiting: 1 })).toEqual({ count: 2, text: "2", waiting: true });
    expect(runningBadge({ running: 140, waiting: 0 })).toEqual({ count: 140, text: "99+", waiting: false });
    // To review never shows on the item.
    expect(runningBadge(runningSummary([], 7))).toBeNull();
  });
});
