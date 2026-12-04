import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunningMark, RunningPopoverView, runningLabel, type RunningPopoverProps } from "../running-popover";
import { runningRows, runningSummary } from "../running";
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

  it("is quiet when nothing runs: a flat, gray sea", () => {
    const markup = mark(runningSummary([]));
    expect(markup).toContain('data-state="done"');
    expect(markup).toContain('data-size="icon"');
    expect(markup).not.toContain("running-count");
    expect(markup).not.toContain("running-waiting");
    expect(runningLabel(runningSummary([]))).toBe("Running: Nothing running");
  });

  it("counts the runs, and its sea moves while any works", () => {
    const markup = mark(runningSummary(rows([FIX, TASK])));
    expect(markup).toContain('data-state="working"');
    expect(markup).toMatch(/data-slot="running-count"[^>]*>2</);
    expect(markup).not.toContain("running-waiting");
  });

  it("shows the agent's dot when a run waits for the person, and keeps the review count apart", () => {
    const summary = runningSummary(rows([WAITING, FIX]), 5);
    const markup = mark(summary);
    expect(markup).toContain('data-slot="running-waiting"');
    expect(markup).toMatch(/data-slot="running-count"[^>]*>2</);
    expect(markup).toMatch(/data-slot="review-count"[^>]*>5</);
    expect(runningLabel(summary)).toBe("Running: 2 running, 1 waits for you, 5 to review");
  });
});
