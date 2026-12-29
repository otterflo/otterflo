import { describe, expect, it } from "vitest";
import { addressOf, chatIn, placeOf, type Address } from "../place";
import { chatId } from "./app-at";

/** Which chat an address shows, and whether a page is beside it. */

const CHAT = chatId(1);
const address = (change: Partial<Address>): Address => ({ workspace: "ws-1", section: "tasks", path: "/tasks", params: {}, search: {}, ...change });

describe("the chat an address names", () => {
  it("is an id, with or without dashes or a title before it, or a new one", () => {
    expect(chatIn(CHAT)).toBe(CHAT);
    expect(chatIn(CHAT.replaceAll("-", ""))).toBe(CHAT);
    expect(chatIn("new")).toBe("new");
  });

  it("is none for anything else, made by hand or not", () => {
    for (const nonsense of ["nonsense", "", "NEW", `${CHAT}x`, 4, true, null, undefined, [CHAT], { chat: CHAT }]) expect(chatIn(nonsense), JSON.stringify(nonsense)).toBeNull();
  });
});

describe("the place an address is", () => {
  it("is a page, with the chat of `?chat=` beside it", () => {
    expect(placeOf(address({ search: { chat: CHAT } }), false)).toEqual({ workspace: "ws-1", section: "tasks", chat: CHAT, page: true });
    expect(placeOf(address({}), false)).toMatchObject({ chat: null, page: true });
  });

  it("is a chat alone at Home's own address, unless a tab without an address of its own is open there", () => {
    const home = address({ section: "files", path: "/", search: { chat: CHAT } });
    expect(placeOf(home, false)).toMatchObject({ chat: CHAT, page: false });
    expect(placeOf(home, true)).toMatchObject({ chat: CHAT, page: true });
    expect(placeOf({ ...home, search: {} }, false)).toMatchObject({ chat: null, page: true });
    expect(placeOf({ ...home, path: "/files/plan-1" }, false)).toMatchObject({ chat: CHAT, page: true });
  });

  it("is the chat of the path on Chats, a new one without, and a page only with something beside it", () => {
    const chats = address({ section: "chats", path: "/chats" });
    expect(placeOf(chats, false)).toMatchObject({ chat: "new", page: false });
    expect(placeOf({ ...chats, params: { chat: `launch-plan-${CHAT.replaceAll("-", "")}` } }, false)).toMatchObject({ chat: CHAT, page: false });
    expect(placeOf({ ...chats, params: { chat: CHAT }, search: { file: "f-1" } }, false)).toMatchObject({ chat: CHAT, page: true });
    // Nothing of the search counts for the chat there, and an empty `?file=` is nothing.
    expect(placeOf({ ...chats, search: { chat: CHAT, file: "" } }, false)).toMatchObject({ chat: "new", page: false });
  });
});

describe("what the matched routes say", () => {
  const match = (change: object) => ({ pathname: "/w/acme/tasks", params: { workspace: "acme" }, search: {}, ...change });

  it("is the workspace by its id once the address resolved to one, its name before that", () => {
    expect(addressOf([match({ staticData: { activity: "tasks" }, context: { gate: { workspaceId: "ws-1" } } })])).toMatchObject({ workspace: "ws-1", section: "tasks", path: "/tasks" });
    expect(addressOf([match({})])).toMatchObject({ workspace: "acme", section: null });
    expect(addressOf([])).toMatchObject({ workspace: null, section: null });
  });
});
