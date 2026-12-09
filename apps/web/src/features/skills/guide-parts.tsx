/*
 * Skills in the Guide (contracts/skills.md, "UI contract"; Paper 3XP2-0, 3YPA-0): STUB, filled in
 * by the skills screens' work. The guide page imports exactly these names.
 */
import type { Team } from "@/lib/api/types";
import type { GuideGroupSize } from "@/features/guide/guide-group";
import type { GuidePlace } from "@/features/memory/model";

/** "Skills" under a part: the workspace's, a teamspace's (its projects' after), or the person's own. */
export function PartSkills(_props: { workspaceId: string; workspaceName: string; place: GuidePlace; canWrite: boolean; size?: GuideGroupSize }) {
  return null;
}

/** How many skills a part holds (the card's folded line); null while loading. */
export function usePartSkillsCount(_workspaceId: string, _place: GuidePlace): number | null {
  return null;
}

/** For Agents: "Skills, as agents get them", each part's list as AGENTS.md has it. */
export function RawSkills(_props: { workspaceId: string; workspaceName: string; teams: readonly Team[] }) {
  return null;
}
