import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RunningRowView } from "@/features/runs/running-popover";
import type { RunningRow } from "@/features/runs/running";
import { openHere } from "../item-cards/item-card";
import { type ChatItems, ChatItemsContext } from "../item-cards/item-context";
import { at, pathIn } from "@/lib/links";
import { IDS, itemsTree, NOW, seedItems, seedMissingTask, SLUG, TASK, WORKSPACE_ID } from "../item-cards/fixtures";
import { applyRunEvents, emptyRunState, type RunState } from "../run-state";
import { parseRunEvent, type RunEvent } from "../run-types";
import { NameText, PlanLine, WorkLineView } from "../work-line";
import { runPieces, type WorkLine } from "../work-lines";

/*
 * Workspace items in a run, as they render (server-side, no browser): the files, folders and tasks
 * a step names are links that open in the app, and plain words when the reader can't open them.
 * Acme's sample tree and tasks (../item-cards/fixtures.ts).
 */

const ORIGIN = "http://app.test";
const LAUNCH_PLAN = "/Marketing/campaigns/Launch plan.md";
const PLAN_HREF = pathIn(SLUG, at.file({ id: IDS.launchPlan, name: "Launch plan.md" }));
const FOLDER_HREF = pathIn(SLUG, at.file({ id: IDS.campaigns, name: "campaigns" }));
const TASK_HREF = pathIn(SLUG, at.task({ id: TASK.id!, title: TASK.title }));

function render(element: ReactElement): string {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  seedItems(client);
  seedMissingTask(client, "MKT-404");
  const items: ChatItems = {
    workspaceId: WORKSPACE_ID,
    place: { origin: ORIGIN, slug: SLUG },
    chatId: null,
    open: () => undefined,
    now: NOW,
    tree: itemsTree(),
  };
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ChatItemsContext, { value: items }, element)));
}

/** The markup's text: tags stripped until none is left (one pass could leave a tag behind). */
function textOf(markup: string): string {
  let text = markup;
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(/<[^<>]*>/g, "");
  }
  return text.replace(/[<>]/g, "");
}

const links = (markup: string) => [...markup.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map((match) => ({ href: match[1], text: textOf(match[2]!) }));

function stateOf(raw: Array<[string, Record<string, unknown>]>): RunState {
  const events = raw.map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })).filter((event): event is RunEvent => event !== null);
  return applyRunEvents({ ...emptyRunState("run-1"), status: "running" }, events);
}

describe("items named in a run", () => {
  it("links a file, a folder and a task the reader can open, by the words the name wrote", () => {
    const markup = render(
      createElement(NameText, {
        parts: ["Read ", { text: "Launch plan.md", path: LAUNCH_PLAN }, " in ", { text: "campaigns", path: "/Marketing/campaigns" }, " for ", { text: "MKT-1", taskId: "MKT-1" }],
      }),
    );
    expect(links(markup)).toEqual([
      { href: PLAN_HREF, text: "Launch plan.md" },
      { href: FOLDER_HREF, text: "campaigns" },
      { href: TASK_HREF, text: "MKT-1" },
    ]);
    expect(markup).toContain('data-item-text="file"');
    expect(markup).toContain('data-item-text="task"');
  });

  it("leaves what the reader can't open as plain words: a file not in the tree, a task they can't see", () => {
    const markup = render(createElement(NameText, { parts: ["Read ", { text: "old.md", path: "/Marketing/old.md" }, " and ", { text: "MKT-404", taskId: "MKT-404" }] }));
    expect(links(markup)).toEqual([]);
    expect(textOf(markup)).toBe("Read old.md and MKT-404");
  });

  it("names the files in a folded line's summary as links", () => {
    const state = stateOf([
      ["step.started", { stepId: "s1", tool: { name: "read", server: "sandbox" }, title: "Read Marketing/campaigns/Launch plan.md", paths: [LAUNCH_PLAN] }],
      ["step.finished", { stepId: "s1", status: "ok", summary: "Done" }],
      ["message.completed", { messageId: "m-1", text: "Read it." }],
    ]);
    const line = runPieces(state).find((piece) => piece.kind === "work")!;
    const markup = render(createElement(WorkLineView, { line: (line as { line: WorkLine }).line, run: state, viewerId: "u-alex" }));
    expect(textOf(markup)).toContain("Read Launch plan.md");
    expect(links(markup)).toEqual([{ href: PLAN_HREF, text: "Launch plan.md" }]);
    expect(markup).toContain('data-work-line="done"');
    expect(markup).toContain('aria-label="Show every step"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain('aria-label="Steps"');
    expect(markup).toContain("1 step");
  });

  it("opens an item here on a plain click, and leaves ⌘, Ctrl and the middle button to the browser", () => {
    const click = (change: Partial<{ button: number; metaKey: boolean; ctrlKey: boolean }>) => {
      const event = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, preventDefault: vi.fn(), ...change };
      const onOpen = vi.fn();
      openHere(event as unknown as Parameters<typeof openHere>[0], onOpen);
      return { opened: onOpen.mock.calls.length, prevented: event.preventDefault.mock.calls.length };
    };
    expect(click({})).toEqual({ opened: 1, prevented: 1 });
    expect(click({ metaKey: true })).toEqual({ opened: 0, prevented: 0 });
    expect(click({ ctrlKey: true })).toEqual({ opened: 0, prevented: 0 });
    expect(click({ button: 1 })).toEqual({ opened: 0, prevented: 0 });
  });

  it("makes a Running row a link to its chat, with its step's file as a link of its own", () => {
    const row: RunningRow = {
      id: "run-1",
      kind: "chat",
      title: "Social video inspiration",
      taskKey: null,
      target: { chatId: "chat-1" },
      status: "running",
      waiting: null,
      step: "Reading Launch plan.md",
      stepParts: ["Reading ", { text: "Launch plan.md", path: LAUNCH_PLAN }],
      place: { kind: "cloud", name: "Otterflo cloud" },
      startedAt: new Date(NOW.getTime() - 42_000).toISOString(),
      costUsd: 0.04,
      agentName: "Otterflo",
      startedBy: { userId: "u-alex", name: "Alex Morgan" },
      canStop: true,
      stopping: false,
    };
    const markup = render(createElement(RunningRowView, { row, now: NOW.getTime(), href: `/w/${SLUG}/chats/chat-1`, onOpen: () => undefined, onStop: () => undefined }));
    expect(links(markup)).toEqual([
      { href: `/w/${SLUG}/chats/chat-1`, text: "Social video inspiration" },
      { href: PLAN_HREF, text: "Launch plan.md" },
    ]);
  });
});

describe("the plan line", () => {
  it("says how far along the plan is and what the agent is on", () => {
    const markup = render(
      createElement(PlanLine, {
        entries: [
          { content: "Find the task and its table", status: "completed" },
          { content: "Read the brand voice", status: "completed" },
          { content: "Find 10 videos and check each link", status: "in_progress" },
          { content: "Fill the table", status: "pending" },
        ],
      }),
    );
    expect(markup.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|")).toContain("|Plan|2 of 4|·|Find 10 videos and check each link|");
    // Closed by default: the items show once it opens.
    expect(markup).not.toContain('aria-label="Plan"');
  });

  it("opens on its items while the agent works: done ones checked, with no change of weight", () => {
    const markup = render(
      createElement(PlanLine, {
        defaultOpen: true,
        entries: [
          { content: "Read the notes", status: "completed" },
          { content: "Tidy them", status: "in_progress" },
          { content: "Save them", status: "pending" },
        ],
      }),
    );
    expect(markup).toContain('aria-label="Plan"');
    expect(markup).toContain('aria-label="Done"');
    expect(markup).toContain('aria-label="In progress"');
    expect(markup).toContain('aria-label="To do"');
    expect(markup).not.toMatch(/font-(semibold|bold|medium)[^"]*"[^>]*>Read the notes/);
  });
});

describe("a script's calls", () => {
  it("open as one row for the script, its calls folded under it", () => {
    const state = stateOf([
      ["step.started", { stepId: "c1", tool: { name: "codemode", server: "agent" }, title: "Run a script" }],
      ["step.started", { stepId: "c1/1", tool: { name: "read_file", server: "otterflo" }, title: "Read /Sales/q4.md", parentStepId: "c1" }],
      ["step.finished", { stepId: "c1/1", status: "ok", summary: "Version 2" }],
      ["step.finished", { stepId: "c1", status: "ok", summary: "Script completed" }],
      ["message.completed", { messageId: "m1", text: "Read it." }],
    ]);
    const line = runPieces(state).find((piece) => piece.kind === "work")!;
    const markup = render(createElement(WorkLineView, { line: (line as { line: WorkLine }).line, run: state, viewerId: "u-alex", defaultOpen: true }));
    const rows = textOf(markup);
    expect(rows).toContain("Ran a script");
    // The call is under the script's row (closed), not a row of the line.
    expect(markup.match(/<li /g)).toHaveLength(1);
    expect(rows).toContain("2 steps");
  });
});
