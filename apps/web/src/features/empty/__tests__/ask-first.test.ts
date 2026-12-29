import { createElement, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AskLine as Line } from "@otterflo/ui/components/empty-state";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import { columnBox, resetColumnBox, type ColumnBox } from "@/features/chats/beside/box";
import { column, resetColumn } from "@/features/chats/beside/column";

/** The line to ask in on an empty page: what it sends, who has it, and who says why it couldn't go. */

const { ask, toastError, writable, line } = vi.hoisted(() => ({
  ask: vi.fn(),
  toastError: vi.fn(),
  writable: new Set<string>(),
  line: { props: null as ComponentProps<typeof Line> | null },
}));
vi.mock("@otterflo/ui/components/empty-state", () => ({
  AskLine: (props: ComponentProps<typeof Line>) => {
    line.props = props;
    return createElement("form", { "data-line": props.value });
  },
}));
vi.mock("@otterflo/ui/components/sonner", () => ({ toast: { error: toastError } }));
vi.mock("@/features/chats/beside/use-ask-here", () => ({ useAskHere: () => ask }));
vi.mock("@/features/files/use-teams", () => ({
  useTeamsByRoot: () => ({ byRoot: new Map(), order: ["general", "marketing"] }),
  useCanWrite: () => (rootId: string) => writable.has(rootId),
}));
vi.mock("@/lib/storage/workspace-storage", () => ({ useTreeState: () => ({ nodes: new Map([["launch", { id: "launch", rootId: "marketing" }]]) }) }));

const { AskFirst } = await import("../ask-first");

let page: BlankPage;
beforeEach(() => {
  page = blankPage();
  ask.mockReset().mockResolvedValue({ chatId: "c-1" });
  toastError.mockReset();
  writable.clear();
  writable.add("general").add("marketing");
  line.props = null;
  resetColumn();
  resetColumnBox();
});
afterEach(() => page.leave());

const draw = async (props: Partial<ComponentProps<typeof AskFirst>> = {}) => {
  await page.draw(createElement(AskFirst, { words: "Make a plan for this week", ...props }));
  return page.body.querySelector("form");
};
const newChatBox = (ready: boolean): ColumnBox => ({ chat: "new", ready, readOnly: false, send: () => Promise.reject(new Error("unused")) });

describe("the line to ask in on an empty page", () => {
  it("starts a chat of its own with the words, in the folder the page says", async () => {
    await draw({ focusId: "launch" });
    expect(line.props!.value).toBe("Make a plan for this week");
    await line.props!.onSend("Make a plan for the launch");
    expect(ask.mock.calls).toEqual([[{ text: "Make a plan for the launch", focusId: "launch", fresh: true }]]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("keeps a new chat that came by itself away, as long as it is there", async () => {
    await draw();
    expect(column.get().emptyPage).toBe(true);
    await page.draw(createElement("p"));
    expect(column.get().emptyPage).toBe(false);
  });

  it("isn't there for someone who can only read", async () => {
    writable.clear();
    expect(await draw()).toBeNull();
    // They have a chat beside the page to ask in.
    expect(column.get().emptyPage).toBe(false);
    writable.add("general");
    expect(await draw()).not.toBeNull();
    // Their own team folder doesn't help in this one.
    expect(await draw({ focusId: "marketing" })).toBeNull();
    expect(await draw({ focusId: "launch" })).toBeNull();
  });

  it("leaves it to the chat to say why a message couldn't go, and says it itself when no chat came", async () => {
    await draw();
    ask.mockRejectedValue(new Error("The budget is used up."));
    columnBox.set(newChatBox(true));
    // The line hears of it too, so it keeps the words.
    await expect(line.props!.onSend("Plan the launch")).rejects.toThrow("The budget is used up.");
    expect(toastError).not.toHaveBeenCalled();

    ask.mockRejectedValue(new Error("The chat didn't open. Try again."));
    for (const box of [null, newChatBox(false), { ...newChatBox(true), chat: "c-2" }]) {
      columnBox.set(box);
      await expect(line.props!.onSend("Plan the launch")).rejects.toThrow();
      expect(toastError).toHaveBeenLastCalledWith("Couldn't send it", { description: "The chat didn't open. Try again." });
    }
    expect(toastError).toHaveBeenCalledTimes(3);
  });
});
