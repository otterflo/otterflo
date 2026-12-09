import { describe, expect, it } from "vitest";
import type { Chat } from "@/lib/api/types";
import { foldSection, isCollapsed, panelSectionId, setAllCollapsed } from "@/features/side-panel/sections";
import { archivedChats, chatsPanelGroups, MORE_RECENT_CHATS, pagedChats, RECENT_CHATS } from "../panel-groups";

/* Chats' side panel: Pinned, Recent, Shared with you and Archived (no Teamspaces: chats belong to people, not teamspaces). */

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

  it("lists the person's own in Recent, a lead that stays first, then newest first; others' in Shared with you", () => {
    const groups = chatsPanelGroups(chats);
    expect(groups.recent.map((each) => each.id)).toEqual(["lead", "new", "old"]);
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
