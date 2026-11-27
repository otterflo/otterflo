import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { applyRunEvent, emptyRunState, type RunState } from "../run-state";
import { parseRunEvent, type Run } from "../run-types";
import { ToolSteps } from "../tool-steps";

const answer = {
  tool: "query_source",
  source: { id: "src-1", name: "Larkspur" },
  sql: "SELECT id, email FROM contacts",
  columns: [
    { name: "id", type: "int8", masked: false },
    { name: "email", type: "text", masked: true },
  ],
  rows: [[1, "a•••@quillfeather.example"]],
  rowCount: 1,
  shown: 1,
  truncated: false,
  audience: { id: "aud-finance", name: "Finance" },
  elapsedMs: 38,
};

function replay(...events: Array<[string, Record<string, unknown>]>): RunState {
  let state = emptyRunState("run-1");
  events.forEach(([type, data], index) => {
    const event = parseRunEvent(type, { seq: index + 1, ...data });
    if (event) state = applyRunEvent(state, event);
  });
  return state;
}

const stepOf = (state: RunState) => (state.blocks[0] as Extract<RunState["blocks"][number], { kind: "steps" }>).steps[0]!;

describe("database answers in a chat's steps", () => {
  it("keep what a query returned with its step", () => {
    const state = replay(
      ["step.started", { stepId: "q1", tool: { name: "query_source", server: "otterflo" }, title: "Query Larkspur" }],
      ["step.finished", { stepId: "q1", status: "ok", summary: "Done", answer }],
    );
    const step = stepOf(state);
    expect(step).toMatchObject({ stepId: "q1", status: "ok", title: "Query Larkspur" });
    expect(step.answer).toMatchObject({ tool: "query_source", sql: answer.sql, result: { rows: answer.rows, rowCount: 1 }, shown: 1 });
  });

  it("drop the step's title and answer when its end arrives hidden for this reader", () => {
    const state = replay(
      ["step.started", { stepId: "q1", tool: { name: "query_source", server: "otterflo" }, title: "Query Larkspur" }],
      ["step.finished", { stepId: "q1", status: "ok", hidden: true, dataSource: "Larkspur" }],
    );
    const step = stepOf(state);
    expect(step).toMatchObject({ stepId: "q1", status: "ok", title: "", hidden: "Larkspur", hiddenKind: "dataSource" });
    expect(step.answer).toBeUndefined();
    expect(JSON.stringify(state)).not.toContain("quillfeather");
  });

  it("ignore an answer that isn't one, and keep the step as it was", () => {
    const state = replay(
      ["step.started", { stepId: "q1", tool: { name: "query_source", server: "otterflo" }, title: "Query Larkspur" }],
      ["step.finished", { stepId: "q1", status: "ok", summary: "Done", answer: { tool: "query_source" } }],
    );
    expect(stepOf(state)).toMatchObject({ status: "ok", summary: "Done" });
    expect(stepOf(state).answer).toBeUndefined();
  });
});

describe("a database step as it renders (W40)", () => {
  const rowan = { userId: "u-rowan", name: "Rowan Alder" };
  const withRun = (state: RunState): RunState => ({ ...state, run: { startedBy: rowan } as Run });

  it("opens on the SQL and the rows, masked for the run's person, with its rows and time at the right", () => {
    const state = withRun(
      replay(
        ["step.started", { stepId: "q1", tool: { name: "query_source", server: "otterflo" }, title: "Query Larkspur" }],
        ["step.finished", { stepId: "q1", status: "ok", summary: "Done", answer: { ...answer, rowCount: 250 } }],
      ),
    );
    const markup = (viewerId: string) => renderToStaticMarkup(createElement(ToolSteps, { steps: stepOfAll(state), run: state, viewerId }));
    const theirs = markup("u-sam");
    expect(theirs).toContain("SELECT id, email FROM contacts");
    expect(theirs).toContain("a•••@quillfeather.example");
    expect(theirs).toContain("email masked for Rowan");
    expect(theirs).toContain("250 rows · 38 ms");
    expect(theirs).toContain("First 1 of 250 rows shown");
    expect(theirs).toContain('aria-expanded="true"');
    expect(markup("u-rowan")).toContain("email masked for you");
  });

  it("shows nothing of it once the step's end arrives hidden", () => {
    const state = withRun(
      replay(
        ["step.started", { stepId: "q1", tool: { name: "query_source", server: "otterflo" }, title: "Query Larkspur" }],
        ["step.finished", { stepId: "q1", status: "ok", hidden: true, dataSource: "Larkspur" }],
      ),
    );
    const html = renderToStaticMarkup(createElement(ToolSteps, { steps: stepOfAll(state), run: state, viewerId: "u-dana" }));
    expect(html).toContain("Larkspur");
    expect(html).not.toContain("SELECT");
    expect(html).not.toContain("Query Larkspur");
  });
});

function stepOfAll(state: RunState) {
  return (state.blocks[0] as Extract<RunState["blocks"][number], { kind: "steps" }>).steps;
}
