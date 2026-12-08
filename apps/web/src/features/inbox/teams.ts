import { useMemo } from "react";
import { useRoutines } from "@/features/routines/use-routines";
import { useTaskTeams } from "@/features/tasks/task-bits";
import type { InboxItem } from "./use-inbox";

/*
 * Which teamspace an Inbox item is about (2026-12-08, the Inbox's side panel): its task's (the
 * team whose key starts the task's ID, `MKT-12`), its routine's, or the team folder its file is
 * in. Anything else (a chat's card, someone asking to join a chat) is the person's own: "Just
 * you". Items carry no team of their own yet, so the web app reads it from what they say.
 */

/** `?team=` for the person's own items. */
export const JUST_YOU = "none";

export interface InboxTeamContext {
  teams: ReadonlyArray<{ id: string; key?: string | null; name: string }>;
  /** Each routine's teamspace, by routine id. */
  routineTeams: ReadonlyMap<string, string>;
}

/** The teamspace an item is about, or null for the person's own. */
export function inboxItemTeam(item: InboxItem, context: InboxTeamContext): string | null {
  if (item.kind === "access_request" || item.kind === "access_denied") return null;
  const routineId = item.kind === "review" ? item.review.routine?.id : undefined;
  if (routineId) {
    const team = context.routineTeams.get(routineId);
    if (team) return team;
  }
  const taskId = item.kind === "review" ? item.review.taskId : item.kind === "approval" ? item.approval.run?.taskId : undefined;
  const prefix = taskId ? /^([A-Za-z]{2,5})-\d+$/.exec(taskId)?.[1]?.toUpperCase() : undefined;
  if (prefix) {
    const team = context.teams.find((candidate) => candidate.key?.toUpperCase() === prefix);
    if (team) return team.id;
  }
  const path = item.kind === "review" ? item.review.path : null;
  const folder = path?.split("/").filter(Boolean)[0]?.toLowerCase();
  if (folder) {
    const team = context.teams.find((candidate) => candidate.name.toLowerCase() === folder);
    if (team) return team.id;
  }
  return null;
}

/** Whether an item shows under `?team=` (a team's id, or `none` for Just you); every item without one. */
export function matchesTeam(item: InboxItem, team: string | undefined, context: InboxTeamContext): boolean {
  if (!team) return true;
  const of = inboxItemTeam(item, context);
  return team === JUST_YOU ? of === null : of === team;
}

/** What `inboxItemTeam` reads, from the teams and routines the app has. */
export function useInboxTeamContext(): InboxTeamContext {
  const { teams } = useTaskTeams();
  const routines = useRoutines();
  return useMemo(
    () => ({ teams, routineTeams: new Map((routines.data ?? []).map((routine) => [routine.id, routine.folder.teamId])) }),
    [teams, routines.data],
  );
}
