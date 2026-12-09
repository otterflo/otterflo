import type { Chat } from "@/lib/api/types";
import { UNTITLED_SKILL } from "./model";

/*
 * Starting a skill (contracts/skills.md, "By hand", "Save as a skill"): the title a new one
 * takes before anyone names it, and the chats a skill can be written from.
 */

/** What a chat's agent is asked for "Save as a skill" (the contract's words). */
export const SAVE_AS_SKILL_MESSAGE = "Save what we did here as a skill";

/** The person's latest chats they can reply in, at most `limit`. */
export function recentChats(chats: readonly Chat[], _meId: string, limit = 4): Chat[] {
  return chats
    .filter((chat) => !chat.archived && chat.access !== "view")
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, limit);
}

/** "Untitled skill", then "Untitled skill 2", "Untitled skill 3" when the place has them already. */
export function untitledTitle(attempt: number): string {
  return attempt <= 1 ? UNTITLED_SKILL : `${UNTITLED_SKILL} ${attempt}`;
}
