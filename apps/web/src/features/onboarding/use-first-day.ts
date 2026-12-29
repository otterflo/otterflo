import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { archivedChatsQuery, chatsListQuery } from "@/features/chats/api";
import { useOpenedAgain } from "@/features/files/home/use-asked";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { isBoolean, useStoredState } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import type { TreeState } from "@/lib/tree/tree-state";
import { onboardingStateQuery } from "./api";
import { broughtFile, firstDay, inFirstDays, type FirstDay, type FirstDayFacts } from "./first-day-rules";
import type { OnboardingState } from "./types";

/*
 * What Home shows in a new company's first two weeks, on a new member's first visit and in a workspace
 * with nothing in it (./first-day-rules.ts). Everybody else is asked about once on each device: after
 * that Home knows at once that it is their usual one.
 */

/** The setup of a company in its first days, for its owners and admins. */
interface SetupAnswer {
  /** Null where there was none, or it is long ago; undefined while that isn't known. */
  setup: OnboardingState | null | undefined;
  /** It couldn't be asked, so nobody knows. */
  failed: boolean;
}

function useSetup(): SetupAnswer {
  const { workspace } = useActiveWorkspace();
  // About the workspace, not the person: one that was made without a setup, or long ago, never gets one.
  const [none, setNone] = useStoredState(`otterflo.onboarding.none.${workspace.id}`, false, isBoolean);
  const asks = workspace.role !== "member" && !none;
  const state = useQuery({ ...onboardingStateQuery(asks ? workspace.id : null), retry: false, staleTime: 10_000 });
  const recent = state.data ? inFirstDays(state.data, Date.now()) : false;
  const never = state.data ? !recent : isApiError(state.error, "not_found");
  useEffect(() => {
    if (never) setNone(true);
  }, [never, setNone]);
  if (!asks || never) return { setup: null, failed: false };
  return { setup: state.data, failed: state.isError && !state.data };
}

export interface HomeDay {
  /** What Home welcomes the person with; null when it is their usual Home, undefined while that isn't known. */
  day: FirstDay | null | undefined;
  /** First things to ask for may still come: what would stand in their place waits, so that nothing moves down. */
  held: boolean;
  setup: OnboardingState | null;
  teams: readonly Team[];
}

/**
 * Whose first day it is on Home, as it was when they opened it: nothing changes under their eyes when
 * they bring in their first file, only when they come back. `unread`: Home couldn't read what it needs
 * to know, so it is the usual one for now.
 */
export function useFirstDay({ files, nothing, since, unread }: Pick<FirstDayFacts, "files" | "nothing" | "since"> & { unread: boolean }): HomeDay {
  const { workspace, me } = useActiveWorkspace();
  const { setup, failed } = useSetup();
  const [over, setOver] = useStoredState(personKey(`otterflo.onboarding.firstDay.${workspace.id}.over`), false, isBoolean);
  const asksChats = !over && (Boolean(setup) || (workspace.role !== "owner" && since === null));
  const chats = useQuery({ ...chatsListQuery(workspace.id), enabled: asksChats });
  const archived = useQuery({ ...archivedChatsQuery(workspace.id), enabled: asksChats });
  const teams = useQuery(teamsQuery(workspace.id));

  const unknown = unread || failed || chats.isError || archived.isError;
  const now = unknown
    ? null
    : firstDay({
        role: workspace.role,
        me: me.user.id,
        now: Date.now(),
        setup,
        chats: chats.data && archived.data ? [...chats.data, ...archived.data] : undefined,
        files,
        nothing,
        since,
        over,
      });
  useEffect(() => {
    if (now === null && !unknown) setOver(true);
  }, [now, unknown, setOver]);

  const opened = useAsOpened(now, workspace.id);
  // The first things to ask for go by the team folders.
  const day = opened && teams.isPending ? undefined : opened;
  return { day, held: day === undefined && (setup !== null || since === null), setup: setup ?? null, teams: teams.data ?? NO_TEAMS };
}

const NO_TEAMS: readonly Team[] = [];

/** What `now` said when the page opened, or as soon as it was known. It is asked again for another `place`, and when somebody opens the page they are on. */
export function useAsOpened<T>(now: T | undefined, place: string): T | undefined {
  const opened = `${place} ${useOpenedAgain()}`;
  const kept = useRef<{ opened: string; value: T } | null>(null);
  if (now !== undefined && kept.current?.opened !== opened) kept.current = { opened, value: now };
  return kept.current?.opened === opened ? kept.current.value : now;
}

/** The folder that says "Drop files here" under what setup put in it: General, until this person has brought in a file. */
export function useFirstFilesFor(files: TreeState): string | null {
  const { me } = useActiveWorkspace();
  const { setup } = useSetup();
  const { byRoot } = useTeamsByRoot();
  const brought = useMemo(() => !setup || broughtFile(setup, files, me.user.id), [setup, files, me.user.id]);
  if (brought) return null;
  return [...byRoot.values()].find((team) => team.isGeneral)?.rootId ?? null;
}
