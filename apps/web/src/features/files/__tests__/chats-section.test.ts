import { describe, expect, it } from "vitest";
import type { Chat } from "@/lib/api/types";
import { clampSectionHeight, filterChats, SECTION_HEIGHT, sectionGroups } from "../chats-section";

const chat = (id: string, createdBy: string): Chat => ({
  id,
  workspaceId: "ws",
  title: id,
  createdBy,
  createdAt: "2026-11-24T10:00:00.000Z",
  updatedAt: "2026-11-24T10:00:00.000Z",
});

describe("chats under the files", () => {
  const chats = [chat("a", "alex"), chat("b", "dana"), chat("c", "alex")];

  it("shows every chat, the person's own, or those that used the open file", () => {
    expect(filterChats(chats, "all", "alex", undefined).map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(filterChats(chats, "mine", "alex", undefined).map((item) => item.id)).toEqual(["a", "c"]);
    expect(filterChats(chats, "file", "alex", [chats[1]!]).map((item) => item.id)).toEqual(["b"]);
    expect(filterChats(chats, "file", "alex", undefined)).toEqual([]);
  });

  it("shows the archived chats with the Archived filter", () => {
    const archived = [{ ...chat("z", "alex"), archived: true }];
    expect(filterChats(chats, "archived", "alex", undefined, archived).map((item) => item.id)).toEqual(["z"]);
    expect(filterChats(chats, "archived", "alex", undefined)).toEqual([]);
  });

  it("puts pinned chats under Pinned, then the rest under Recent, within the rows it shows", () => {
    const listed = [{ ...chat("p", "alex"), pinned: true }, chat("a", "alex"), chat("b", "dana")];
    expect(sectionGroups(listed, 20).map((group) => [group.label, group.chats.map((item) => item.id)])).toEqual([
      ["Pinned", ["p"]],
      ["Recent", ["a", "b"]],
    ]);
    // Without pins, one list with no heading, as before.
    expect(sectionGroups(chats, 2)).toEqual([{ label: null, chats: [chats[0], chats[1]] }]);
    expect(sectionGroups([listed[0]!], 20).map((group) => group.label)).toEqual(["Pinned"]);
  });

  it("keeps the section between its smallest and largest height", () => {
    expect(clampSectionHeight(10)).toBe(SECTION_HEIGHT.min);
    expect(clampSectionHeight(5000)).toBe(SECTION_HEIGHT.max);
    expect(clampSectionHeight(300.4)).toBe(300);
  });
});
