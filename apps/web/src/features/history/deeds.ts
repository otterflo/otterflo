import { useEffect, useRef, useState } from "react";
import type { ChangedThing, ChangeEntry, FilesEntry } from "@/features/changes/change-entries";
import type { Picture } from "@/features/changes/picture-of";
import { momentTitle } from "@/lib/time";
import { askingOf, canAskAbout, wordsIn } from "./asking";
import { leadOf, leadOfMaker, leadOfThing, type Lead } from "./leads";
import { useLineTools } from "./tools";
import type { HistoryLink } from "./use-links";

/*
 * What can be done with a line of History, or with one of several things in it: the same for the buttons
 * on it and for its menu.
 */

export interface Undoing {
  /** "Undo just this", or "Bring it back" for what is gone. */
  words: string;
  run: () => void;
  /** It is on its way. */
  busy: boolean;
  /** Why it can't be done now: "Otterflo is still working on this". */
  waits: string | null;
}

export interface Deeds {
  /** The line's id, `data-line` on it. */
  id: string;
  /** The thing as it is now. */
  open: HistoryLink | null;
  /** The thing with its own History, at this change. */
  versions: HistoryLink | null;
  /** What it came from, for the reader's own: "Open the chat". */
  maker: { words: string; link: HistoryLink } | null;
  ask: { words: string; run: () => void } | null;
  undo: Undoing | null;
}

export const lineId = (entry: Pick<ChangeEntry, "key">, thing?: Pick<ChangedThing, "nodeId">): string => (thing ? `${entry.key} ${thing.nodeId}` : entry.key);

export const isInLine = (id: string, { key }: Pick<ChangeEntry, "key">): boolean => id === key || id.startsWith(`${key} `);

/** What a way to who did it is called. */
export function makerWords(lead: Lead): string {
  const kind = "item" in lead ? lead.item.kind : null;
  return kind === "routine" ? "Open the routine" : kind === "task" ? "Open the task" : "Open the chat";
}

/** The thing itself, without its History. */
const plain = (lead: Lead): Lead => ("item" in lead ? { item: lead.item } : lead);
const hasMoment = (lead: Lead | null): lead is Lead => lead !== null && "item" in lead && Boolean(lead.version || lead.moment);

export function useDeeds(
  entry: ChangeEntry,
  {
    thing,
    title,
    picture,
    canChange,
    undo,
  }: {
    /** One of several things in the line. */
    thing?: ChangedThing;
    /** What the line, or this thing in it, is called once it was read. */
    title: string;
    picture: Picture | null;
    /** The reader can have it changed, not only ask about it. */
    canChange: boolean;
    undo: Undoing | null;
  },
): Deeds {
  const { linkTo, point, tree, rootOfTeam } = useLineTools();
  const id = lineId(entry, thing);
  const lead = thing ? leadOfThing(thing) : leadOf(entry);
  const maker = leadOfMaker(entry);
  const deeds: Deeds = {
    id,
    open: lead && linkTo(plain(lead)),
    versions: hasMoment(lead) ? linkTo(lead) : null,
    maker: maker && { words: makerWords(maker), link: linkTo(maker) },
    ask: canAskAbout(entry, thing)
      ? {
          words: canChange ? "Ask for a change" : "Ask about this",
          run: () => {
            const said = { title, text: wordsIn(picture), when: momentTitle(entry.at, new Date()), canChange };
            const asking = askingOf(entry, said, { tree: tree(), rootOfTeam }, thing);
            if (asking) point({ line: id, entry: entry.key, asking });
          },
        }
      : null,
    undo,
  };
  useLineDeeds(deeds);
  return deeds;
}

/** Tells the list's one menu what can be done with a line. */
export function useLineDeeds(deeds: Deeds): void {
  const { lines } = useLineTools();
  const { id } = deeds;
  const latest = useRef(deeds);
  useEffect(() => {
    latest.current = deeds;
  });
  useEffect(() => {
    lines.set(id, latest);
    return () => {
      if (lines.get(id) === latest) lines.delete(id);
    };
  }, [id, lines]);
}

/** Whether the reader may change any of these things. */
export function useMayChange(things: readonly ChangedThing[]): boolean {
  const { canWrite } = useLineTools();
  return things.some(({ rootId, nodeId }) => canWrite(rootId, nodeId));
}

/** Undo for changes to files. Null where there is nothing to undo, or for someone who can only read them. */
export function useUndoFiles(entry: FilesEntry, { thing, isAtWork, mayChange }: { thing?: ChangedThing; /** An agent is in one of them right now. */ isAtWork: boolean; mayChange: boolean }): Undoing | null {
  const { undo } = useLineTools();
  const [busy, setBusy] = useState(false);
  const things = thing ? [thing] : entry.things;
  // What is gone can only come back: a change in it from before that can't be undone.
  const lost = new Set(things.flatMap((each) => (each.gone && each.happened !== "deleted" ? each.undo.map(({ nodeId }) => nodeId) : [])));
  const changes = (thing ?? entry).undo.filter(({ nodeId }) => !lost.has(nodeId));
  if (!mayChange || changes.length === 0) return null;
  return {
    words: things.some(({ happened }) => happened !== "deleted") ? "Undo just this" : things.length > 1 ? "Bring them back" : "Bring it back",
    run: () => {
      if (busy) return;
      setBusy(true);
      void undo(changes).finally(() => setBusy(false));
    },
    busy,
    waits: isAtWork ? `${isRunning(entry) ? (entry.by.agent?.name ?? "An agent") : "An agent"} is still working on this` : null,
  };
}

/** The run that did it goes on. */
export const isRunning = ({ run }: FilesEntry): boolean => run !== null && run.finishedAt === null;
