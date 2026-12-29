import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetColumn } from "../column";
import { usePanelRoom, type PanelRoom } from "../panel-room";
import { appAt, chatId, memoryStorage } from "./app-at";

/** The side panel next to a chat and a page: whether it shows, and what ⌘B changes. */

const CHAT = chatId(1);
const WIDTH = 270;

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  resetColumn();
});

/** The panel on Tasks in a window this wide, and what the person's own choice became. */
async function panel(width: number, { chat = true, open = true, act }: { chat?: boolean; open?: boolean; act?: (room: PanelRoom) => void } = {}) {
  vi.stubGlobal("innerWidth", width);
  const app = await appAt(chat ? `/w/acme/tasks?chat=${CHAT}` : "/w/acme/tasks");
  const choice = { open, set: vi.fn((next: boolean) => void (choice.open = next)) };
  const room = app.says(() => usePanelRoom(choice, WIDTH));
  act?.(room);
  return { shown: room.open, over: room.over, chose: choice.set.mock.calls.length ? choice.open : null };
}

describe("the side panel beside a chat", () => {
  it("has its place while all three fit, and steps aside when they don't", async () => {
    expect(await panel(1440)).toEqual({ shown: true, over: false, chose: null });
    expect(await panel(1080)).toEqual({ shown: true, over: false, chose: null });
    expect(await panel(1079)).toEqual({ shown: false, over: false, chose: null });
    expect(await panel(740)).toEqual({ shown: false, over: false, chose: null });
  });

  it("stays in any window without a chat", async () => {
    expect(await panel(960, { chat: false })).toEqual({ shown: true, over: false, chose: null });
    expect(await panel(960, { chat: false, open: false })).toEqual({ shown: false, over: false, chose: null });
  });

  it("takes ⌘B as the person's choice only where it has a place", async () => {
    expect((await panel(1440, { act: (room) => room.toggle() })).chose).toBe(false);
    expect((await panel(1440, { open: false, act: (room) => room.toggle() })).chose).toBe(true);
    // It lies over the page then, and what they chose for a wide window stays.
    expect((await panel(960, { act: (room) => room.toggle() })).chose).toBeNull();
    expect((await panel(960, { open: false, act: (room) => room.toggle() })).chose).toBeNull();
    expect((await panel(960, { act: (room) => room.set(true) })).chose).toBeNull();
  });
});
