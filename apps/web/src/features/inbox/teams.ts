import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { chatWorkQuery } from "@/features/chats/chat-work";
import { useRoutines } from "@/features/routines/use-routines";
import type { InboxLineContext } from "./rows";

/*
 * Which team folder an Inbox item is about: its routine's, its task's (the team whose key starts the
 * task's ID, `MKT-12`), or the one its chat works in. Anything else (someone asking to join a chat) is
 * the person's own: "Just you". What says its team itself doesn't ask here.
 */

/** `?team=` for the person's own items. */
export const JUST_YOU = "none";

export interface InboxTeamContext {
  teams: ReadonlyArray<{ id: string; key?: string | null; name: string }>;
  /** Each routine's team folder, by routine id. */
  routineTeams: ReadonlyMap<string, string>;
  /** The team folder each chat works in, by chat id. */
  chatTeams?: ReadonlyMap<string, string>;
}

/** The team of what an item comes from: its routine's, its task's (the team whose key starts the task's code), or what its chat is about. */
export function teamReader(context: InboxTeamContext): InboxLineContext["teamOf"] {
  const byKey = new Map(context.teams.flatMap((team) => (team.key ? [[team.key.toUpperCase(), team.id] as const] : [])));
  return ({ routineId, taskId, chatId }) => {
    const prefix = /^([A-Za-z]{2,5})-\d+$/.exec(taskId ?? "")?.[1]?.toUpperCase();
    return (routineId && context.routineTeams.get(routineId)) || (prefix && byKey.get(prefix)) || (chatId && context.chatTeams?.get(chatId)) || null;
  };
}

/** The same, from the teams, routines and chats the app has. */
export function useTeamReader(): InboxLineContext["teamOf"] {
  const { workspace } = useActiveWorkspace();
  const { teams } = useTaskTeams();
  const routines = useRoutines().data;
  const work = useQuery(chatWorkQuery(workspace.id)).data;
  return useMemo(
    () =>
      teamReader({
        teams,
        routineTeams: new Map((routines ?? []).map((routine) => [routine.id, routine.folder.teamId])),
        chatTeams: new Map(Object.values(work ?? {}).flatMap(({ chatId, about }) => (about?.teamId ? [[chatId, about.teamId] as const] : []))),
      }),
    [teams, routines, work],
  );
}
