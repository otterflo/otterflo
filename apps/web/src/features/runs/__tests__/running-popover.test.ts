import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { showCutText } from "@otterflo/ui/lib/cut-text";
import { AgentsAtWorkView, RunningMark, RunningPopoverView, RunningRowView, runningLabel, type RunningPopoverProps } from "../running-popover";
import { runningBadge, runningItemKind, runningRows, runningSummary, type RunningRow } from "../running";
import { ALEX, entry, SAM } from "./helpers";

const NOW = Date.parse("2026-12-03T10:00:00.000Z");
const noop = () => {};
const popover = (props: Partial<RunningPopoverProps>) =>
  renderToStaticMarkup(createElement(RunningPopoverView, { rows: [], now: NOW, onOpen: noop, onStop: noop, ...props }));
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

describe("the list of agents at work", () => {
  it("says nothing is running once the last one ended", () => {
    const markup = popover({});
    expect(markup).toContain(">Agents at work<");
    expect(markup).toContain("Nothing is running.");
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

  it("lies still, and says for whom, while a run waits for somebody else", () => {
    const asked = (startedBy: typeof SAM) => popover({ rows: rows([entry({ status: "waiting_approval", waiting: null, currentStep: "Send the email", startedBy })]) });
    expect(asked(SAM)).toContain(">Waiting for Sam<");
    // The question went to somebody else, about a run of the reader's own.
    expect(asked(ALEX)).toContain(">Waiting for an answer<");
    for (const markup of [asked(SAM), asked(ALEX)]) {
      expect(markup).toContain('data-state="done"');
      expect(markup).not.toMatch(/data-state="working"|Send the email|text-warning/);
    }
  });

  it("cuts what a row has no room for at its end, and shows it whole under the pointer", () => {
    const [waiting, task] = rows([WAITING, TASK]);
    const cut = (row: RunningRow) =>
      [...renderToStaticMarkup(createElement(RunningRowView, { row, now: NOW, onOpen: noop, onStop: noop })).matchAll(/data-cut="" dir="auto"[^>]*>([^<]*)</g)].map(([, words]) => words);
    expect(cut(waiting!)).toEqual(["Summarize Q4 pipeline", "· Save summary.md", "Otterflo · Otterflo cloud · 58 s · $0.02"]);
    expect(cut(task!)).toEqual(["Draft launch emails", "Write emails.md", "Claude Code · Alex&#x27;s MacBook Pro · 6 min · $0.74"]);
    expect(RunningRowView({ row: waiting!, now: NOW, onOpen: noop, onStop: noop }).props.onPointerEnter).toBe(showCutText);
  });

  it("shows many runs, with no Stop where the person may not stop one, and nothing to keep or rewind", () => {
    const markup = popover({ rows: rows([WAITING, FIX, TASK, ROUTINE]) });
    expect(markup).toContain("4 running");
    expect(markup).toContain("Monday metrics");
    expect(markup).not.toContain('aria-label="Stop Monday metrics"');
    expect(markup).not.toMatch(/review|Keep|Rewind/i);
  });
});

describe("the button for agents at work", () => {
  const mark = (summary: Parameters<typeof RunningMark>[0]["summary"]) => renderToStaticMarkup(createElement(RunningMark, { summary }));
  const button = (summary: Parameters<typeof RunningMark>[0]["summary"]) => renderToStaticMarkup(createElement(AgentsAtWorkView, { summary }));

  it("isn't there when nothing runs", () => {
    const summary = runningSummary([]);
    expect(runningItemKind(summary)).toBe("hidden");
    expect(mark(summary)).toBe("");
    expect(button(summary)).toBe("");
    expect(runningLabel(summary)).toBe("No agents at work");
  });

  it("shows the sea, moving, and how many work", () => {
    const summary = runningSummary(rows([FIX, TASK]));
    const markup = button(summary);
    expect(markup).toContain('data-state="working"');
    expect(markup).toMatch(/data-slot="running-count"[^>]*>2</);
    expect(markup).not.toContain("data-waiting");
    expect(markup).not.toContain("amber");
    expect(markup).toContain('aria-label="2 agents at work"');
    expect(runningLabel(runningSummary(rows([FIX])))).toBe("1 agent at work");
  });

  it("lies still when none of them can go on: each waits for its turn or for somebody else", () => {
    const [queued, asked] = [entry({ id: "run-queued", status: "queued" }), entry({ id: "run-asked", status: "waiting_approval", startedBy: SAM })];
    const markup = button(runningSummary(rows([queued, asked])));
    expect(markup).toContain('data-state="done"');
    expect(markup).toMatch(/data-slot="running-count"[^>]*>2</);
    expect(button(runningSummary(rows([queued, asked, FIX])))).toContain('data-state="working"');
    expect(button(runningSummary(rows([queued, asked, WAITING])))).toContain('data-state="working"');
  });

  it("turns the number amber when one waits for the person, and says so", () => {
    const summary = runningSummary(rows([WAITING, FIX]));
    const markup = button(summary);
    expect(markup).toMatch(/data-slot="running-count"[^>]*data-waiting=""/);
    expect(markup).toContain("bg-tag-amber");
    // The sea stays: it is still an agent at work.
    expect(markup).toContain('data-state="working"');
    expect(markup).toContain('aria-label="2 agents at work, 1 waits for you"');
  });
});

describe("how many work", () => {
  it("counts the runs at work, amber when any waits, nothing when none works", () => {
    expect(runningBadge({ running: 0, waiting: 0 })).toBeNull();
    expect(runningBadge({ running: 3, waiting: 0 })).toEqual({ count: 3, text: "3", waiting: false });
    expect(runningBadge({ running: 2, waiting: 1 })).toEqual({ count: 2, text: "2", waiting: true });
    expect(runningBadge({ running: 140, waiting: 0 })).toEqual({ count: 140, text: "99+", waiting: false });
  });
});
