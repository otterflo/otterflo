import { describe, expect, it } from "vitest";
import type { Routine } from "../types";
import { madeHere } from "../use-made-here";

const BLAKE = "00000000-0000-4000-8000-00000000000a";
const CASEY = "00000000-0000-4000-8000-00000000000b";
const CHAT = "00000000-0000-4000-8000-0000000000c1";
const OTHER_CHAT = "00000000-0000-4000-8000-0000000000c2";

const routine = (id: string, chatId: string | null, ownerId = BLAKE) =>
  ({
    id,
    owner: { userId: ownerId, name: "Blake Parker" },
    action: chatId ? { kind: "chat", chatId } : { kind: "task", title: "{{routine}}", description: "", status: "todo" },
  }) as Pick<Routine, "id" | "owner" | "action">;

const asked = { before: new Set(["old"]), chat: CHAT, readerId: BLAKE };

describe("the routine that was asked for", () => {
  it("is the new one that writes in the chat it was asked in", () => {
    expect(madeHere([routine("old", OTHER_CHAT), routine("new", CHAT)], asked)).toBe("new");
  });

  it("may make tasks and have no chat", () => {
    expect(madeHere([routine("new", null)], asked)).toBe("new");
  });

  it("isn't one that was there before, one of another chat, or somebody else's", () => {
    expect(madeHere([routine("old", CHAT)], asked)).toBeNull();
    expect(madeHere([routine("new", OTHER_CHAT)], asked)).toBeNull();
    expect(madeHere([routine("new", null, CASEY), routine("newer", CHAT, CASEY)], asked)).toBeNull();
  });

  it("is none while no chat is beside the page", () => {
    expect(madeHere([routine("new", null)], { ...asked, chat: null })).toBeNull();
  });
});
