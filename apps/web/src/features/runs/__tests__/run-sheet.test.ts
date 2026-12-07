import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { applyRunEvents, emptyRunState, withRun } from "@/features/chats/run-state";
import { parseRunEvent, type Run, type RunEvent } from "@/features/chats/run-types";
import { workingWord } from "@/features/chats/working-words";
import { RunSheetReviewFooter, runSheetModel } from "../run-sheet";
import { AD_PATH, ALEX, card, entry, run } from "./helpers";

const NOW = Date.parse("2026-12-03T10:00:00.000Z");

function stateOf(base: Run, raw: Array<[string, Record<string, unknown>]>) {
  const events = raw.map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })).filter((event): event is RunEvent => event !== null);
  return applyRunEvents({ ...emptyRunState(base.id), run: base }, events);
}
const STARTED: Array<[string, Record<string, unknown>]> = [
  ["run.started", { run: run() }],
  ["step.started", { stepId: "s1", tool: { name: "read_file", server: "otterflo" }, title: "Read the Acme brand kit" }],
];
const usage = { inputTokens: 18_400, outputTokens: 2_100, costCents: 3.1 };
const model = (state: ReturnType<typeof stateOf>, listed = false) =>
  runSheetModel({ target: { runId: "run-fix", path: AD_PATH }, state, entry: listed ? entry() : null, viewerId: ALEX.userId, now: NOW });

describe("the run sheet", () => {
  it("shows a working run live, how long and what it cost, leaving the step to its work line", () => {
    const shown = model(stateOf(run(), STARTED), true);
    // The run's otter word, which screen readers hear as "Working".
    expect(shown).toMatchObject({ kind: "fix", title: "Fixing Instagram feed ad 4:5", outcome: "working", line: workingWord("run-fix"), spoken: "Working", waiting: null, reason: null });
    expect(shown.meta).toEqual(["Otterflo", "Otterflo cloud", "58 s", "$0.02"]);
  });

  it("says the run waits for the person, with what it asks", () => {
    const shown = model(stateOf(run(), [...STARTED, ["approval.requested", { approval: card() }]]));
    expect(shown).toMatchObject({ outcome: "working", line: "Waiting for you · Save Instagram feed ad 4:5.html", waiting: { kind: "approval" } });
    expect(shown.spoken).toBeUndefined();
  });

  it("says it fixed the file once the run changed it", () => {
    // The store reads the run again once it ended: its finish time comes with it.
    const ended = withRun(
      stateOf(run(), [...STARTED, ["run.finished", { status: "finished", summary: "Recolored 110 layers.", usage, changedFiles: [AD_PATH], conflicts: [] }]]),
      run({ status: "finished", finishedAt: "2026-12-03T09:59:50.000Z", changedFiles: [AD_PATH] }),
    );
    const shown = model(ended);
    expect(shown).toMatchObject({ outcome: "fixed", line: "Fixed it", reason: null });
    // How long it ran, not how long ago it started.
    expect(shown.meta).toEqual(["Otterflo", "48 s", "$0.03"]);
  });

  it("says it couldn't fix it, in the run's own words", () => {
    const sentence = "Two layers use a photo's own colors, so I left the file as it is.";
    const ended = stateOf(run({ status: "finished", finishedAt: "2026-12-03T09:59:50.000Z" }), [
      ...STARTED,
      ["run.finished", { status: "finished", summary: sentence, usage, changedFiles: [], conflicts: [] }],
    ]);
    expect(model(ended)).toMatchObject({ outcome: "unfixed", line: "Couldn't fix it", reason: sentence });
  });

  it("offers Keep all and Rewind all for the files that wait, else where to go", () => {
    const footer = (files: Array<{ name: string }>) =>
      renderToStaticMarkup(createElement(RunSheetReviewFooter, { files, onKeepAll: () => {}, onRewindAll: () => {}, links: createElement("a", { href: "#" }, "Open the file") }));
    const two = footer([{ name: "emails.md" }, { name: "subject lines.md" }]);
    expect(two).toContain("2 files wait for you");
    expect(two).toContain("Keep all");
    expect(two).toContain("Rewind all");
    expect(footer([{ name: "Instagram feed ad 4:5.html" }])).toContain("Instagram feed ad 4:5.html waits for you");
    const none = footer([]);
    expect(none).toContain("Open the file");
    expect(none).not.toContain("Keep");
  });
});
