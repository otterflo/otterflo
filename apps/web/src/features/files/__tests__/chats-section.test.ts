import { describe, expect, it } from "vitest";
import type { Chat } from "@/lib/api/types";
import { clampSectionHeight, filterChats, SECTION_HEIGHT } from "../chats-section";

const chat = (id: string, createdBy: string): Chat => ({
  id,
  workspaceId: "ws",
  title: id,
  createdBy,
  createdAt: "2026-11-24T10:00:00.000Z",
  updatedAt: "2026-11-24T10:00:00.000Z",
});

describe("chats under the files", () => {
  const chats = [chat("a", "priya"), chat("b", "dana"), chat("c", "priya")];

  it("shows every chat, the person's own, or those that used the open file", () => {
    expect(filterChats(chats, "all", "priya", undefined).map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(filterChats(chats, "mine", "priya", undefined).map((item) => item.id)).toEqual(["a", "c"]);
    expect(filterChats(chats, "file", "priya", [chats[1]!]).map((item) => item.id)).toEqual(["b"]);
    expect(filterChats(chats, "file", "priya", undefined)).toEqual([]);
  });

  it("keeps the section between its smallest and largest height", () => {
    expect(clampSectionHeight(10)).toBe(SECTION_HEIGHT.min);
    expect(clampSectionHeight(5000)).toBe(SECTION_HEIGHT.max);
    expect(clampSectionHeight(300.4)).toBe(300);
  });
});
