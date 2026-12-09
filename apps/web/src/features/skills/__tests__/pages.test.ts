import { describe, expect, it } from "vitest";
import type { Chat } from "@/lib/api/types";
import { recentChats, SAVE_AS_SKILL_MESSAGE } from "../new-skill-page";
import { teamMode } from "../settings-page";

/* New skill's "start from a chat" list, and Settings › Skills' per-teamspace mode. */

const chat = (over: Partial<Chat>): Chat => ({ id: "c", workspaceId: "w", title: "Chat", createdBy: "u", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", ...over });

describe("recentChats", () => {
  it("lists the newest chats the person can reply in, at most 4", () => {
    const chats = [
      chat({ id: "old", updatedAt: "2026-12-01T00:00:00Z" }),
      chat({ id: "new", updatedAt: "2026-12-08T00:00:00Z" }),
      chat({ id: "archived", updatedAt: "2026-12-07T00:00:00Z", archived: true }),
      chat({ id: "view", updatedAt: "2026-12-06T00:00:00Z", access: "view" }),
      chat({ id: "a", updatedAt: "2026-12-05T00:00:00Z" }),
      chat({ id: "b", updatedAt: "2026-12-04T00:00:00Z" }),
      chat({ id: "c2", updatedAt: "2026-12-03T00:00:00Z" }),
    ];
    expect(recentChats(chats, "u").map((each) => each.id)).toEqual(["new", "a", "b", "c2"]);
  });

  it("asks the chat's agent in the contract's words", () => {
    expect(SAVE_AS_SKILL_MESSAGE).toBe("Save what we did here as a skill");
  });
});

describe("teamMode", () => {
  it("is the teamspace's own mode, else Save it", () => {
    const settings = { teams: [{ teamId: "hearth", mode: "ask" as const }] };
    expect(teamMode(settings, "hearth")).toBe("ask");
    expect(teamMode(settings, "fern")).toBe("auto");
  });
});
