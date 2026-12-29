import { createElement, type RefObject } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AskHere } from "@otterflo/ui/components/ask-here";
import { ACME, memoryStorage, personAt } from "@/features/chats/beside/__tests__/app-at";
import { blankPage } from "@/features/chats/beside/__tests__/blank-page";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import type { Asking } from "../asking";
import type { Pointing } from "../pointing";

const ask = vi.fn<(message: object) => Promise<{ chatId: string }>>();
vi.mock("@/features/chats/beside/use-ask-here", () => ({ useAskHere: () => ask }));
/** The small box, as the line gives it what to show. */
let box: Parameters<typeof AskHere>[0] | null = null;
vi.mock("@otterflo/ui/components/ask-here", () => ({
  AskHere: (props: Parameters<typeof AskHere>[0]) => {
    box = props;
    return null;
  },
}));
const told = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@otterflo/ui/components/sonner", () => ({ toast: told }));
const { AskLine } = await import("../ask-line");
const { usePointing } = await import("../pointing");
const { aboutForTests } = await import("@/features/chats/beside/about");

const asking: Asking = { about: { kind: "node", id: "brief", label: "The brief", placeholder: "Ask for a change" }, chatId: "chat-1", focusId: "m" };
let page: ReturnType<typeof blankPage>;

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  page = blankPage();
  ask.mockReset();
  told.error.mockReset();
});
afterEach(() => {
  page.leave();
  vi.unstubAllGlobals();
});

it("points at one line at a time, and keeps the ring when the question went out", async () => {
  let now!: Pointing;
  let there = ["a", "b"];
  const area: RefObject<HTMLElement | null> = { current: null };
  function Lines() {
    now = usePointing(area, (entry) => there.includes(entry));
    return null;
  }
  const at = () => (now.pointed ? `${now.pointed.line}${now.pointed.isOpen ? " open" : ""}` : null);
  await page.draw(createElement(Lines));
  await page.after(() => now.point({ line: "a", entry: "a", asking }));
  expect(at()).toBe("a open");
  expect(aboutForTests.get()?.label).toBe("The brief");
  await page.after(() => now.point({ line: "b brief", entry: "b", asking }));
  expect(at()).toBe("b brief open");
  await page.after(() => now.asked());
  expect(at()).toBe("b brief");
  // Asked again, the box comes back. Once more takes it all away.
  await page.after(() => now.point({ line: "b brief", entry: "b", asking }));
  expect(at()).toBe("b brief open");
  await page.after(() => now.point({ line: "b brief", entry: "b", asking }));
  expect(at()).toBeNull();
  expect(aboutForTests.get()).toBeNull();
  // A line that goes takes its ring along.
  await page.after(() => now.point({ line: "a", entry: "a", asking }));
  there = ["b"];
  await page.draw(createElement(Lines));
  expect(at()).toBeNull();
});

it("keeps the words of a question that couldn't go, for that person and that line", async () => {
  const onAsked = vi.fn();
  const draw = (line: string, person = personAt(ACME)) =>
    page.draw(createElement(ActiveWorkspaceContext, { value: person }, createElement(AskLine, { key: `${line} ${person.me.user.id}`, line, asking, onAsked, onCancel: () => undefined })));
  await draw("a");
  await page.after(() => box!.onChange("shorter "));
  ask.mockRejectedValueOnce(new Error("No connection"));
  await page.after(async () => box!.onSend());
  expect(told.error).toHaveBeenCalledOnce();
  expect([box!.value, box!.sending, onAsked.mock.calls.length]).toEqual(["shorter ", false, 0]);

  await draw("b");
  expect(box!.value).toBe("");
  const alex = personAt(ACME);
  await draw("a", { ...alex, me: { ...alex.me, user: { ...alex.me.user, id: "u-sam" } } });
  expect(box!.value).toBe("");

  await draw("a");
  expect(box!.value).toBe("shorter ");
  ask.mockResolvedValueOnce({ chatId: "chat-1" });
  await page.after(async () => box!.onSend());
  expect(ask).toHaveBeenLastCalledWith({ text: "shorter", about: asking.about, chatId: "chat-1", focusId: "m" });
  expect(onAsked).toHaveBeenCalledOnce();
  await draw("b");
  await draw("a");
  expect(box!.value).toBe("");
});
