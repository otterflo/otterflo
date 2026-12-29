import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { queryKeys } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { chatsListQuery } from "@/features/chats/api";
import { useOwnChat } from "@/features/chats/beside/use-chat-beside";
import { runKeys } from "@/features/runs/api";
import type { RunningRow } from "@/features/runs/running";
import { useRunning } from "@/features/runs/use-running";
import { useTeamFilter } from "@/features/side-panel/team-filter";
import { routineKeys, routinesQuery } from "./api";
import { isRunActive, standing, type Standing } from "./display";
import { openRoutineId, parseRoutinesPath, type RoutinesLocation } from "./paths";
import type { Routine } from "./types";

/*
 * What the Routines screens read: every routine the person can see (one request feeds the side
 * panel and every list), what goes on now, and where a routine opens.
 */

export function useRoutines() {
  const { workspace } = useActiveWorkspace();
  return useQuery(routinesQuery(workspace.id));
}

export function useRoutinesLocation(): RoutinesLocation {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return useMemo(() => parseRoutinesPath(pathname), [pathname]);
}

/**
 * What goes now for each routine, of the runs this person can open: the one that waits for them, else
 * the newest. Live, with the rest of what the app knows to be at work.
 */
export function useRoutineRuns(): ReadonlyMap<string, RunningRow> {
  const { rows } = useRunning();
  return useMemo(() => {
    const byRoutine = new Map<string, RunningRow>();
    for (const row of rows) {
      const id = row.target.routineId;
      if (id && !byRoutine.has(id)) byRoutine.set(id, row);
    }
    return byRoutine;
  }, [rows]);
}

export interface Going {
  /** Its runs at work that the reader can open. */
  rows: readonly RunningRow[];
  /** A run of somebody else's: the reader learns only that there is one. */
  unseen: Extract<Standing, { kind: "working" | "waiting" }> | null;
}

/** What goes on with one routine now, for its page. */
export function useGoing(routine: Routine): Going {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const { rows: all, loaded } = useRunning();
  const rows = useMemo(() => all.filter((row) => row.target.routineId === routine.id), [all, routine.id]);
  const run = routine.lastRun?.run;
  // The routine can be the first to know that a run goes. Then the list of what runs is read at once.
  const early = loaded && run?.canRead && isRunActive(run.status) && !rows.some(({ id }) => id === run.id) ? run.id : null;
  useEffect(() => {
    if (early) void queryClient.invalidateQueries({ queryKey: runKeys.running(workspace.id) });
  }, [early]);

  // Whoever can open a run has it in that list.
  const stands = rows.length || !loaded || run?.canRead ? null : standing(routine);
  return { rows, unseen: stands?.kind === "working" || stands?.kind === "waiting" ? stands : null };
}

/**
 * A run that starts or ends changes what its routine says, so the routines are read again then, and so is
 * the chat it starts in: nobody wrote there, so an open one doesn't know.
 */
export function useFreshRoutines() {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const { rows, loaded } = useRunning();
  const own = rows.filter(({ target }) => target.routineId);
  const last = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (!loaded) return;
    const before = last.current;
    last.current = new Set(own.map(({ id }) => id));
    const started = own.filter(({ id }) => before && !before.has(id));
    if (!before || (!started.length && before.size === own.length)) return;
    const chats = started.flatMap(({ target }) => (target.chatId ? [queryKeys.chat(target.chatId), queryKeys.messages(target.chatId)] : []));
    for (const queryKey of [routineKeys.all(workspace.id), ...chats]) void queryClient.invalidateQueries({ queryKey });
  }, [loaded, own.map(({ id }) => id).join(",")]);
}

/** The chat a routine writes in, for who can open it: its owner, and who it is shared with. Null for everyone else, and for one that makes tasks. */
export function useRoutineChat(): (routine: Pick<Routine, "action" | "owner">) => string | null {
  const { me, workspace } = useActiveWorkspace();
  const chats = useQuery(chatsListQuery(workspace.id)).data;
  return useCallback(
    ({ action, owner }) => {
      const chatId = action.kind === "chat" ? action.chatId : null;
      return chatId && (owner.userId === me.user.id || chats?.some((chat) => chat.id === chatId)) ? chatId : null;
    },
    [chats, me.user.id],
  );
}

/** Where a routine opens: its page, with its own chat beside it, and still with the team folder the panel is filtered by. */
export function useRoutineTarget(): (routine: Pick<Routine, "id" | "name" | "action" | "owner">) => ReturnType<typeof at.routine> & { search: { team?: string; chat?: string } } {
  const routines = useRoutines().data;
  const openId = openRoutineId(useRoutinesLocation());
  const chatOf = useRoutineChat();
  const ownChat = useOwnChat();
  const { chosen } = useTeamFilter();
  const open = openId ? routines?.find((routine) => routine.id === openId) : undefined;
  const leaving = open ? chatOf(open) : null;
  return (routine) => ({ ...at.routine(routine), search: { ...(chosen ? { team: chosen } : {}), ...ownChat(chatOf(routine), leaving) } });
}
