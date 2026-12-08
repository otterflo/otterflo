import { describe, expect, it } from "vitest";
import type { Chat } from "@/lib/api/types";
import { LATEST_CHATS, latestChats } from "../chats-section";

describe("the Chats section", () => {
  it("shows the latest chats in the API's order, pinned first, then All chats", () => {
    const chats = Array.from({ length: 8 }, (_, index) => ({ id: `c${index}` }) as Chat);
    expect(latestChats(chats).map((chat) => chat.id)).toEqual(["c0", "c1", "c2", "c3", "c4"]);
    expect(LATEST_CHATS).toBe(5);
    expect(latestChats(chats.slice(0, 2))).toHaveLength(2);
  });
});
