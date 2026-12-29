import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { hiddenStepsLead, stepRows } from "../hidden-text";
import { applyRunEvents, emptyRunState, type RunBlock, type StepView } from "../run-state";
import { parseRunEvent } from "../run-types";
import { WorkRows } from "../work-line";
import { runPieces, turnSteps } from "../work-lines";

/*
 * A step Otterflo couldn't place (contracts/chat-sharing.md, "Hidden parts"): a failed read of a
 * folder no team has, a shell command. It counts as every folder, so it stays hidden from a reader
 * who can't open one of them, but it names none: it may never have touched them.
 */

const steps = (blocks: readonly RunBlock[]): StepView[] => blocks.flatMap((block) => (block.kind === "steps" ? block.steps : []));

describe("a step Otterflo couldn't place", () => {
  it("reads the API's marker as hidden with no place", () => {
    const events = [
      parseRunEvent("step.started", { seq: 1, stepId: "s1", hidden: true, unplaced: true })!,
      parseRunEvent("step.finished", { seq: 2, stepId: "s1", status: "error", hidden: true, unplaced: true })!,
    ];
    expect(events[0]).toMatchObject({ type: "step.started", stepId: "s1", hidden: "", hiddenKind: "unplaced", title: "" });
    const [step] = steps(applyRunEvents(emptyRunState("run-1"), events).blocks);
    expect(step).toMatchObject({ stepId: "s1", hidden: "", hiddenKind: "unplaced", status: "error", title: "" });
  });

  it("says so in place of a folder, and folds a run of them into one line", () => {
    expect(hiddenStepsLead(1, { kind: "unplaced" })).toBe("A step Otterflo couldn't place");
    expect(hiddenStepsLead(2, { kind: "unplaced" })).toBe("2 steps Otterflo couldn't place");
    expect(hiddenStepsLead(1, { kind: "folder" })).toBe("A step in");
    const unplaced = (stepId: string): StepView => ({ stepId, tool: { name: "", server: "" }, title: "", status: "ok", summary: null, hidden: "", hiddenKind: "unplaced" });
    const rows = stepRows([unplaced("s1"), unplaced("s2"), { ...unplaced("s3"), hidden: "Customer data", hiddenKind: "folder" }]);
    expect(rows.map((row) => (row.type === "hidden" ? `${row.place.kind}:${row.place.name}:${row.steps.length}` : row.key))).toEqual([
      "unplaced::2",
      "folder:Customer data:1",
    ]);
  });

  it("draws the line without naming a folder", () => {
    const run = applyRunEvents(emptyRunState("run-1"), [
      parseRunEvent("step.started", { seq: 1, stepId: "s1", hidden: true, unplaced: true })!,
      parseRunEvent("step.finished", { seq: 2, stepId: "s1", status: "error", hidden: true, unplaced: true })!,
    ]);
    const markup = renderToStaticMarkup(
      createElement(QueryClientProvider, { client: new QueryClient() }, createElement(WorkRows, { steps: turnSteps(runPieces(run)), run, viewerId: "u-sam" })),
    );
    expect(markup).toContain("A step Otterflo couldn&#x27;t place");
    expect(markup).not.toContain("A step in");
    expect(markup).not.toContain("Customer data");
  });
});
