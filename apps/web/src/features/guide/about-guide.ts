import type { About } from "@/features/chats/beside/about";
import type { Memory } from "@/features/memory/types";
import type { Skill } from "@/features/skills/types";
import type { Team } from "@/lib/api/types";

/*
 * What a message beside the Guide is about: all of it, or a team folder's part, by the team's id; and one
 * thing agents remember, or a skill, when someone asks about just that. Plain functions.
 */

/** The id of the Guide itself, where a team folder's part has its team's (contracts/product-api.md, "What a message is about"). */
export const WHOLE_GUIDE = "workspace";

const PLACEHOLDER = "Ask for a change";

export function aboutGuide(team: Pick<Team, "id" | "name"> | null): About {
  return { kind: "guide", id: team?.id ?? WHOLE_GUIDE, label: team ? `Guide for ${team.name}` : "Guide", placeholder: PLACEHOLDER };
}

/**
 * One thing agents remember, on the page it is on. Null for a person's own: the words would stand in the
 * chat, where others may read them.
 */
export function aboutMemory(page: About, memory: Pick<Memory, "id" | "text" | "scope">): About | null {
  if (memory.scope === "personal") return null;
  return { ...page, label: memory.text, parts: [{ kind: "memory", label: memory.text, id: memory.id }] };
}

/** A skill is the folder it is in. The workspace's own have none and are a part of the Guide. */
export function aboutSkill(page: About, { id, title, scope }: Pick<Skill, "id" | "title" | "scope">): About {
  return scope === "workspace" ? { ...page, label: title, parts: [{ kind: "skill", label: title, id }] } : { kind: "node", id, label: title, placeholder: PLACEHOLDER };
}
