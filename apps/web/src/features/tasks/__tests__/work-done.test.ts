import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HelperRow } from "@/features/swarms/types";
import { emptyTree } from "@/lib/tree/tree-state";
import type { Run, Task, TaskRunning } from "../types";

/* What an agent's finished work left on a task, and "What should change?" under it. */

const kept = vi.hoisted(() => ({ words: "" }));
vi.mock("@/lib/api/use-workspace", () => ({ useActiveWorkspace: () => ({ me: { user: { id: "u-alex", name: "Alex Morgan" } }, workspace: { id: "ws-1", name: "Acme", slug: "acme", role: "member" } }) }));
vi.mock("@/shell/use-open-item", () => ({ useOpenItem: () => ({ openNode: () => undefined, opening: () => null, open: () => undefined }) }));
vi.mock("@/lib/storage/workspace-storage", () => ({ useWorkspaceStorage: () => null, useTreeState: () => emptyTree }));
vi.mock("@/features/chats/dictation/dictation-control", () => ({ DictationControl: () => null }));
vi.mock("@/features/chats/drafts", async (original) => ({
  ...(await original<typeof import("@/features/chats/drafts")>()),
  draftsOf: () => ({ get: () => ({ text: kept.words }), write: () => undefined }),
  useDraftPart: () => kept.words,
}));

const { WorkDone } = await import("../work-done");
const { againInput, canSayMore, finishedRun, helpersWithFiles, pageStart } = await import("../what-changed");
const { leadHelpersQuery } = await import("@/features/swarms/api");

const RUN = {
  id: "run-1",
  agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" },
  model: { provider: "anthropic", id: "claude-opus-5-5" },
  budget: { maxCostCents: 500, maxMinutes: 30 },
  mode: "auto",
  startedBy: { userId: "u-alex", name: "Alex Morgan" },
  status: "finished",
  changedFiles: ["/Marketing/faq.md", "/Marketing/prices.md"],
} as unknown as Run;
const RUNNING: TaskRunning = { runId: "run-2", agentName: "Claude Code", startedFor: "Sam Taylor", startedAt: "2026-12-28T10:00:00.000Z" };
const TASK = { id: "MKT-12", status: "in_review", running: null, error: null } as unknown as Task;

function draw({ task = {}, run = RUN, helpers, ...props }: { task?: Partial<Task>; run?: Run; helpers?: HelperRow[]; shown?: boolean; canChange?: boolean } = {}): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (helpers) client.setQueryData(leadHelpersQuery(run.id).queryKey, { swarm: {}, helpers } as never);
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(WorkDone, { task: { ...TASK, ...task }, run, own: "task-node", canChange: true, me: "u-alex", workspaceId: "ws-1", ...props })),
  );
}
const ASKS = 'aria-label="What should change?"';

beforeEach(() => {
  kept.words = "";
});

describe("what an agent's work left on a task", () => {
  it("stands open while someone looks at it, and is one line afterwards", () => {
    const open = draw({ shown: true });
    expect(open).toContain("faq.md");
    expect(open).toContain(ASKS);
    const folded = draw({ task: { status: "done" } });
    expect(folded).toMatch(/aria-expanded="false"[^>]*>.*2 files changed/);
    expect(folded).not.toContain("faq.md");
    expect(folded).toContain(ASKS);
  });

  it("takes words where work can go on, never while an agent works or from who can only read", () => {
    expect(draw({ task: { status: "in_progress" } })).not.toContain(ASKS);
    expect(draw({ task: { status: "done", running: RUNNING } })).not.toContain(ASKS);
    expect(draw({ shown: true, canChange: false })).not.toContain(ASKS);
    expect(draw({ task: { status: "canceled" } })).not.toContain(ASKS);
    // Nothing changed: only the line to write in, and nothing at all without it.
    const nothing = { ...RUN, changedFiles: [] };
    expect(draw({ run: nothing, shown: true })).toContain(ASKS);
    expect(draw({ run: nothing, canChange: false })).toBe("");
  });

  it("keeps words that weren't sent in view when an agent has begun, and sends nothing until it is done", () => {
    kept.words = "Make it shorter.";
    const html = draw({ task: { status: "in_progress", running: RUNNING } });
    expect(html).toContain("Make it shorter.");
    expect(html).toMatch(/<button[^>]*aria-label="Send"[^>]*disabled=""/);
    expect(html).toContain("Claude Code is still working on this. You can send it once that is done.");
  });

  it("has a line for each subagent with files, and none for one the reader can't see", () => {
    const helper = (helper: string, title: string, files: number) =>
      ({ helper, task: { id: helper, title, path: "", team: "Development" }, state: "finished", run: { id: `run-${helper}` }, review: { files } }) as unknown as HelperRow;
    const rows = [helper("DEV-13", "Table", 3), helper("DEV-14", "Nothing here", 0), { hidden: true, state: "finished" } as unknown as HelperRow];
    expect(helpersWithFiles(rows).map(({ helper }) => helper)).toEqual(["DEV-13"]);
    const lead = { ...RUN, swarm: { id: "sw-1", counts: { finished: 3 }, startedCount: 3 } } as unknown as Run;
    const html = draw({ run: lead, helpers: rows, shown: true });
    expect(html).toContain("DEV-13");
    expect(html).toContain("3 files");
    expect(html).not.toContain("DEV-14");
    expect(draw({ run: lead, helpers: rows, task: { status: "done" } })).toContain("5 files changed");
  });
});

describe("the words that send work back", () => {
  it("start the same agent again: one's own as it was, somebody else's with nothing of theirs", () => {
    expect(againInput(RUN, "u-alex", "Shorter")).toMatchObject({ agent: "claude-code", note: "Shorter", budget: RUN.budget });
    expect(againInput(RUN, "u-sam", "Shorter")).toEqual({ agent: "claude-code", note: "Shorter" });
  });

  it("need finished work, and a task that reads", () => {
    const task = { id: "MKT-12", status: "done", running: null, error: null } as const;
    expect(canSayMore({ task, run: RUN, canChange: true, words: "" })).toBe(true);
    expect(canSayMore({ task: { ...task, error: "No title" }, run: RUN, canChange: true, words: "" })).toBe(false);
    expect(canSayMore({ task, run: null, canChange: true, words: "Shorter" })).toBe(false);
  });

  it("are about the newest run that finished, also after one that failed", () => {
    const item = (run: Partial<Run>) => ({ type: "run", at: "", by: null, run: { ...RUN, ...run } }) as never;
    expect(finishedRun([item({ id: "a" }), item({ id: "b" }), item({ id: "c", status: "failed" })])?.id).toBe("b");
    expect(finishedRun([item({ status: "running" })])).toBeNull();
  });
});

it("shows how a new page starts: its title and the first words", () => {
  expect(pageStart([{ kind: "heading", text: "Exports" }, { kind: "text", text: "One" }, { kind: "text", text: "Two" }, { kind: "text", text: "Three" }])).toEqual({ title: "Exports", text: ["One", "Two"] });
  expect(pageStart([])).toBeNull();
});
