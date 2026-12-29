import { describe, expect, it } from "vitest";
import type { Chat } from "@/lib/api/types";
import { rowTime } from "@/lib/time";
import { foldSection, isCollapsed, panelSectionId, setAllCollapsed } from "@/features/side-panel/sections";
import { archivedChats, chatDays, chatsOfTeam, chatsPanelGroups, MORE_RECENT_CHATS, pagedChats, RECENT_CHATS } from "../panel-groups";

/* Chats' side panel: Pinned, the person's own chats by day, Shared with you, Archived, and the chats of each team folder. */

const chat = (id: string, minutesAgo: number, extra: Partial<Chat> & { lead?: unknown } = {}): Chat & { lead?: unknown } => ({
  id,
  workspaceId: "w",
  title: id,
  createdBy: "u1",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: new Date(Date.parse("2026-12-08T12:00:00Z") - minutesAgo * 60_000).toISOString(),
  access: "owner",
  ...extra,
});

describe("Chats' side panel sections", () => {
  const chats = [
    chat("old", 300),
    chat("pin-b", 500, { pinned: true }),
    chat("new", 1),
    chat("pin-a", 5, { pinned: true, access: "reply" }),
    chat("theirs", 10, { access: "view" }),
    chat("lead", 400, { lead: { plan: "/Private/plans/x.md", going: 1, total: 3, needsYou: 0 } }),
    chat("gone", 2, { archived: true }),
  ];

  it("puts every pin under Pinned in the person's order, whoever's chat it is", () => {
    expect(chatsPanelGroups(chats).pinned.map((each) => each.id)).toEqual(["pin-b", "pin-a"]);
  });

  it("lists the person's own newest first, a lead that stays by its time like the rest; others' in Shared with you", () => {
    const groups = chatsPanelGroups(chats);
    expect(groups.recent.map((each) => each.id)).toEqual(["new", "old", "lead"]);
    expect(groups.shared.map((each) => each.id)).toEqual(["theirs"]);
  });

  it("keeps archived chats out of the lists, and lists Archived newest first", () => {
    const groups = chatsPanelGroups(chats);
    expect([...groups.pinned, ...groups.recent, ...groups.shared].map((each) => each.id)).not.toContain("gone");
    expect(archivedChats([chat("a", 50, { archived: true }), chat("b", 5, { archived: true })]).map((each) => each.id)).toEqual(["b", "a"]);
  });

  it("pages Recent: the first ten, then ten more at a time", () => {
    const many = Array.from({ length: 25 }, (_, index) => index);
    expect(pagedChats(many, 0)).toEqual({ shown: many.slice(0, RECENT_CHATS), more: true });
    expect(pagedChats(many, MORE_RECENT_CHATS).shown).toHaveLength(20);
    expect(pagedChats(many, 2 * MORE_RECENT_CHATS)).toEqual({ shown: many, more: false });
  });
});

describe("the days of the list", () => {
  // Noon in this computer's zone, a Tuesday: days are the reader's own.
  const now = new Date(2026, 11, 8, 12, 0);
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 30).toISOString();
  const on = (id: string, day: number, hour: number) => ({ ...chat(id, 0), updatedAt: at(day, hour) });

  it("are Today, a weekday for the six days before, and one name for all that is older", () => {
    const days = chatDays([on("a", 8, 11), on("b", 8, 7), on("c", 7, 18), on("d", 2, 9), on("e", 1, 9), on("f", 1, 8)], now);
    expect(days.map((day) => [day.title, day.chats.map((each) => each.id)])).toEqual([
      ["Today", ["a", "b"]],
      ["Monday", ["c"]],
      ["Wednesday", ["d"]],
      ["Earlier", ["e", "f"]],
    ]);
  });

  it("tell clock times under a day's name, and dates under Earlier", () => {
    const days = chatDays([on("a", 8, 7), on("c", 4, 18), on("e", 1, 9)], now);
    expect(days.map((day) => rowTime(day.chats[0]!.updatedAt, day.now))).toEqual(["7:30 AM", "6:30 PM", "Dec 1"]);
  });

  it("are none without chats", () => {
    expect(chatDays([], now)).toEqual([]);
  });
});

describe("a team folder's chats", () => {
  it("are those about something in it, pinned and shared ones too, newest first", () => {
    const chats = [chat("old", 90), chat("pinned", 60, { pinned: true }), chat("theirs", 5, { access: "view" }), chat("other", 1), chat("none", 2), chat("gone", 3, { archived: true })];
    const teams: Record<string, string | null> = { old: "dev", pinned: "dev", theirs: "dev", other: "sales", none: null, gone: "dev" };
    const teamOf = (each: Chat) => teams[each.id] ?? null;
    expect(chatsOfTeam(chats, "dev", teamOf).map((each) => each.id)).toEqual(["theirs", "pinned", "old"]);
    expect(chatsOfTeam(chats, "sales", teamOf).map((each) => each.id)).toEqual(["other"]);
    expect(chatsOfTeam(chats, "marketing", teamOf)).toEqual([]);
  });
});

describe("a section folded by default (Chats' Archived)", () => {
  const archived = panelSectionId("chats", "archived");
  const known = ["chats-pinned", "chats-recent", "chats-shared", archived];

  it("is folded until the person opens it, and its id in the list then means open", () => {
    expect(isCollapsed([], archived, true)).toBe(true);
    const opened = foldSection([], archived, false, true);
    expect(opened).toEqual([archived]);
    expect(isCollapsed(opened, archived, true)).toBe(false);
    expect(foldSection(opened, archived, true, true)).toEqual([]);
    // Other sections as always.
    expect(isCollapsed(["chats-recent"], "chats-recent")).toBe(true);
  });

  it("opens and folds with Expand all and Collapse all, other activities' sections untouched", () => {
    const open = setAllCollapsed(["design-shared", "chats-recent"], known, true, [archived]);
    expect(open).toEqual(["design-shared", archived]);
    expect(known.every((id) => !isCollapsed(open, id, id === archived))).toBe(true);
    const folded = setAllCollapsed(open, known, false, [archived]);
    expect(known.every((id) => isCollapsed(folded, id, id === archived))).toBe(true);
    expect(folded).toContain("design-shared");
  });
});
