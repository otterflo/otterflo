import { useQuery } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";
import { HeaderTime } from "@otterflo/ui/components/page-header";
import { HistoryLine, type LinePlace, type LineWords } from "@/features/changes/thing-history";
import { useHistoryState, useThingHistory, type ShownHistory } from "@/features/changes/use-thing-history";
import { useNow } from "@/features/chats/use-now";
import { versionsQuery } from "@/features/files/content";
import { instructionVersionsQuery } from "@/features/instructions/api";
import type { InstructionLayers } from "@/features/instructions/types";
import { recentMemoryQuery } from "@/features/memory/api";
import type { GuidePlace } from "@/features/memory/model";
import { recentSkillsQuery } from "@/features/skills/api";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { atTime, pageTime } from "@/lib/time";
import type { TreeNode } from "@/lib/tree/tree-state";
import { byOf } from "@/features/changes/change-entries";
import { changePlace, memoryChanges, newestChanges, notesChanges, skillChanges, storedChanges, wordCounts, type GuideChange } from "./changes";
import { storedTitle } from "./stored-part";

/*
 * The Guide's History, as every page has one: the clock says when something in it changed last, and
 * opens the list of what changed in the chat's place.
 */

export interface GuideHistory extends ShownHistory<GuideChange> {
  /** The clock for the page's top row. Null while nothing changed yet. */
  clock: ReactNode;
  /** Shows the newest change. */
  showNewest: () => void;
}

type Newest = { at: string; by: string };

const newestOf = (all: readonly (Newest | null)[]): Newest | null => all.reduce((newest, each) => (each && (!newest || Date.parse(each.at) > Date.parse(newest.at)) ? each : newest), null);

/** The whole Guide's with its `layers`, or that of one team folder's part with its `notes`. */
export function useGuideHistory({ place, layers, notes }: { place: GuidePlace | null; layers?: InstructionLayers; notes?: TreeNode }): GuideHistory {
  const { workspace, me } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const meId = me.user.id;
  const state = useHistoryState(place?.scope === "team" ? `guide:${place.teamId}` : "guide");
  const now = new Date(useNow(60_000));

  const memories = useQuery({ ...recentMemoryQuery(workspace.id), retry: false });
  const skills = useQuery({ ...recentSkillsQuery(workspace.id), retry: false });
  const everyone = useQuery({ ...instructionVersionsQuery(workspace.id, "workspace"), enabled: state.open && layers !== undefined && layers.workspace.version > 0 });
  const own = useQuery({ ...instructionVersionsQuery(workspace.id, "personal"), enabled: state.open && layers !== undefined && layers.personal.version > 0 });
  const files = useQuery({ ...versionsQuery(session?.storage as NonNullable<typeof session>["storage"], workspace.id, notes?.id ?? "", notes?.version ?? null), enabled: state.open && Boolean(session && notes) });

  const lately = useMemo(() => [memoryChanges(memories.data?.items ?? [], place, meId), skillChanges(skills.data?.items ?? [], place, meId)], [memories.data, skills.data, place, meId]);
  const day = now.toDateString();
  const changes = useMemo(
    () =>
      newestChanges(
        storedChanges("workspace", storedTitle("workspace"), everyone.data ?? [], meId),
        storedChanges("personal", "what's just for you", own.data ?? [], meId),
        notesChanges(files.data ?? [], meId),
        ...lately,
      ),
    [everyone.data, own.data, files.data, lately, meId, day],
  );
  const texts = [everyone, own, files];
  const shown = useThingHistory<GuideChange>(state, {
    history: {
      changes: texts.some((query) => query.isLoading) ? null : changes,
      failed: texts.some((query) => query.isError),
      retry: () => texts.forEach((query) => query.isError && void query.refetch()),
    },
    line: ChangeLine,
  });

  const newest = newestOf([
    ...(layers ? [layers.workspace, layers.personal] : []).map(({ updatedAt, updatedBy }) => (updatedAt ? { at: updatedAt, by: updatedBy ? byOf(updatedBy, updatedBy.agent, null, meId).text : "someone" } : null)),
    notes ? { at: notes.updatedAt, by: byOf(notes.updatedBy, notes.updatedBy.agent ?? null, null, meId).text } : null,
    ...lately.map(([change]) => (change ? { at: change.at, by: change.by.text } : null)),
  ]);
  const label = newest ? `Changed by ${newest.by === "You" ? "you" : newest.by} ${atTime(newest.at, now)}` : "";
  return {
    ...shown,
    showNewest: () => state.show(),
    clock: newest ? (
      <HeaderTime
        time={pageTime(newest.at, now)}
        label={label}
        aria-label={`History. ${label}`}
        aria-pressed={state.open}
        onClick={() => (state.open ? state.close() : state.show())}
        className="aria-pressed:bg-selected aria-pressed:text-foreground"
      />
    ) : null,
  };
}

const words = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "word" : "words"}`;

/** A line of it: with the words that came and went, or where it was. */
function ChangeLine({ change, ...line }: { change: GuideChange } & LinePlace) {
  const { workspace } = useActiveWorkspace();
  const said = useMemo((): LineWords[] => {
    const place = changePlace(change, workspace.name);
    if (place) return [{ text: place }];
    if (change.what !== "text" || !change.texts) return [];
    const { removed, added } = wordCounts(change.texts.before, change.texts.after);
    return [...(removed > 0 ? [{ text: words(removed), mark: "removed" as const }] : []), ...(added > 0 ? [{ text: words(added), mark: "added" as const }] : [])];
  }, [change, workspace.name]);
  return <HistoryLine change={change} words={said} {...line} />;
}
