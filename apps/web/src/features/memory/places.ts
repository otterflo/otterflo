/*
 * Where a memory can go, for the Remember something dialog's "Where" (contracts/memory.md,
 * "Scopes"): How we work (the workspace's; a member suggests), each teamspace the person is in,
 * its projects that have a memory file, and Just for you. As plain functions over the teams and
 * the person's rights, so tests need no token.
 */
import type { Team } from "@/lib/api/types";
import type { GuidePlace } from "./model";
import type { Memory, MemoryPart, MemoryTarget, Named } from "./types";

export interface MemoryPlace {
  /** `workspace`, `personal`, `team:<id>` or `project:<id>`. */
  key: string;
  /** "How we work", "Fernway", "Fernway · Spring launch", "Just for you". */
  label: string;
  target: MemoryTarget;
  team: Team | null;
  project: Named | null;
  /** The person can't add here, only suggest (a member and How we work; a teamspace they only read). */
  suggest: boolean;
  /** Who reads it: "Agents working in Fernway read it before their tasks." */
  hint: string;
}

/** A place's key, from a Guide part or a memory. */
export function placeKeyOf(where: GuidePlace | Pick<Memory, "scope" | "team" | "project">): string {
  if (where.scope === "workspace" || where.scope === "personal") return where.scope;
  if ("teamId" in where) return `team:${where.teamId}`;
  if (where.scope === "project") return `project:${where.project?.id ?? ""}`;
  return `team:${where.team?.id ?? ""}`;
}

export function memoryPlaces(input: {
  workspaceName: string;
  canManage: boolean;
  /** The teamspaces the person is in, in the Guide's order (General first). */
  teams: readonly Team[];
  canWrite: (team: Team) => boolean;
  /** The memory files the person can open: their projects come from here. */
  parts: readonly MemoryPart[];
}): MemoryPlace[] {
  const places: MemoryPlace[] = [
    {
      key: "workspace",
      label: "How we work",
      target: { scope: "workspace" },
      team: null,
      project: null,
      suggest: !input.canManage,
      hint: input.canManage
        ? `Every agent in ${input.workspaceName} reads it before its tasks, clients' included.`
        : "Owners and admins add it or not. Then every agent reads it before its tasks.",
    },
  ];
  for (const team of input.teams) {
    const write = input.canWrite(team);
    places.push({
      key: `team:${team.id}`,
      label: team.name,
      target: { scope: "team", teamId: team.id },
      team,
      project: null,
      suggest: !write,
      hint: write ? `Agents working in ${team.name} read it before their tasks.` : `You can only read ${team.name}: someone who can edit it adds it or not.`,
    });
    for (const part of input.parts) {
      if (part.scope !== "project" || part.team?.id !== team.id || !part.project) continue;
      places.push({
        key: `project:${part.project.id}`,
        label: `${team.name} · ${part.project.name}`,
        target: { scope: "project", teamId: team.id, projectId: part.project.id },
        team,
        project: part.project,
        suggest: !part.canEdit,
        hint: `Agents working on ${part.project.name} read it before their tasks.`,
      });
    }
  }
  places.push({
    key: "personal",
    label: "Just for you",
    target: { scope: "personal" },
    team: null,
    project: null,
    suggest: false,
    hint: "Only your own agents read it, in chats nobody else is in.",
  });
  return places;
}
