import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import { runningRows, type RunningRow } from "../running";
import { ALEX, entry } from "./helpers";

/*
 * The button in the workspace row and its list, live: when it is there, and what Stop does. The runs
 * are made up, and every part of the page a person clicks is a stand-in that keeps its click.
 */
const live = vi.hoisted(() => ({ rows: [] as RunningRow[], stop: vi.fn(async () => undefined) }));
const clicks = vi.hoisted(() => new Map<string, () => void>());
const list = vi.hoisted(() => ({ open: (_: boolean): void => undefined }));
type Around = { children?: ReactNode };
vi.mock("../use-running", () => ({ useRunning: () => ({ rows: live.rows, entries: [], loaded: true }) }));
vi.mock("@/features/chats/use-runs", () => ({ useRunsStore: () => ({ stop: live.stop }) }));
vi.mock("@/shell/use-open-item", () => ({ useOpenItem: () => ({ open: () => undefined, href: () => "/w/acme/chats/chat-1" }) }));
vi.mock("@/features/swarms/stop-confirm", () => ({
  LeadStopDialog: ({ runId, leadAgent, going, onConfirm }: { runId: string | null; leadAgent: string; going: number; onConfirm: () => void }) => {
    clicks.set("Yes, stop", onConfirm);
    return runId ? createElement("dialog", null, `Stop ${leadAgent} and ${going}?`) : null;
  },
}));
vi.mock("@otterflo/ui/components/sonner", () => ({ toast: () => undefined }));
vi.mock("@otterflo/ui/components/button", () => ({
  Button: ({ onClick, children, "aria-label": label }: Around & { onClick: () => void; "aria-label": string }) => {
    clicks.set(label, onClick);
    return createElement("button", { "aria-label": label }, children);
  },
}));
vi.mock("@otterflo/ui/components/tooltip", () => ({ Tooltip: ({ children }: Around) => children, TooltipTrigger: ({ render }: { render: ReactNode }) => render, TooltipContent: () => null }));
vi.mock("@otterflo/ui/components/popover", () => ({
  Popover: ({ onOpenChange, children }: Around & { onOpenChange: (open: boolean) => void }) => {
    list.open = onOpenChange;
    return children;
  },
  PopoverTrigger: ({ "aria-label": label }: { "aria-label": string }) => createElement("button", { "aria-label": label, "data-trigger": "" }),
  PopoverContent: ({ children }: Around) => children,
}));

const { AgentsAtWork } = await import("../running-popover");

const TASK = entry({ id: "run-task", kind: "task", title: "Draft launch emails", target: { taskId: "MKT-12" } });
const LEAD = entry({ id: "run-lead", kind: "chat", title: "Rebuild the pricing page", target: { chatId: "chat-1" }, agent: { id: "claude-code", name: "Claude Code" }, helpers: { going: 2, total: 3 } });

let page: BlankPage;
beforeEach(() => {
  clicks.clear();
  live.stop.mockClear();
  page = blankPage();
});
afterEach(() => page.leave());

const at = (entries: Parameters<typeof runningRows>[0]) => {
  live.rows = runningRows(entries, () => null, ALEX.userId);
  return page.draw(createElement(AgentsAtWork, { place: "row" }));
};
const button = () => page.body.querySelector("[data-trigger]")?.getAttribute("aria-label") ?? null;
const words = () => page.body.textContent;

describe("agents at work, in the workspace row", () => {
  it("is a button while one works, and nothing at all while none does", async () => {
    await at([]);
    expect(page.body.querySelectorAll("button")).toHaveLength(0);
    await at([TASK]);
    expect(button()).toBe("1 agent at work");
    await at([]);
    expect(button()).toBeNull();
  });

  it("keeps an open list when its last run ends, until the person closes it", async () => {
    await at([TASK]);
    await page.after(() => list.open(true));
    await at([]);
    expect([button(), words()]).toEqual(["No agents at work", expect.stringContaining("Nothing is running.")]);
    await page.after(() => list.open(false));
    expect(button()).toBeNull();
  });

  it("stops a run at once, and asks first for one whose subagents would stop with it", async () => {
    await at([TASK, LEAD]);
    await page.after(() => list.open(true));
    await page.after(clicks.get("Stop Draft launch emails")!);
    expect(live.stop.mock.calls).toEqual([["run-task"]]);
    expect(words()).not.toContain("Stop Claude Code and 2?");

    await page.after(clicks.get("Stop Rebuild the pricing page")!);
    expect(live.stop.mock.calls).toEqual([["run-task"]]);
    expect(words()).toContain("Stop Claude Code and 2?");
    await page.after(clicks.get("Yes, stop")!);
    expect(live.stop.mock.calls).toEqual([["run-task"], ["run-lead"]]);
  });
});
