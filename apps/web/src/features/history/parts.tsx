import { useMemo, useState, type ReactNode } from "react";
import { OpenChevron } from "@otterflo/ui/components/open-row";
import { changeTags, type ChangeTag } from "@/features/changes/change-tags";
import type { ChangedThing, FilesEntry, RepoEntry } from "@/features/changes/change-entries";
import type { HistoryRepoChange } from "@/features/changes/history-answer";
import { useEntryPicture } from "@/features/changes/use-change-picture";
import { UndoTurnDialog } from "@/features/github/changes/undo";
import type { UndoAbility } from "@/features/github/changes/types";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { lineId, useDeeds, useLineDeeds, useMayChange, useUndoFiles, type Undoing } from "./deeds";
import { leadOfThing, leadToLines } from "./leads";
import { Line, type LineState } from "./line";
import { ThingMark } from "./thing-mark";
import { useLineTools } from "./tools";
import { useTurnUndo } from "./undo-others";

/*
 * A line with several things in it, or with several turns of an agent in a repository: it opens to each
 * of them, with a picture and an Undo of its own.
 */

/** The lines that are open, for as long as the page lives: coming back, they still are. */
const opened = new Set<string>();

export interface Opens {
  isOpen: boolean;
  toggle: () => void;
}

/** Whether a line is open. Null for one that has nothing to open. */
export function useOpens(key: string, count: number): Opens | null {
  const [isOpen, setOpen] = useState(() => opened.has(key));
  if (count < 2) return null;
  return {
    isOpen,
    toggle: () => {
      if (isOpen) opened.delete(key);
      else opened.add(key);
      setOpen(!isOpen);
    },
  };
}

/** What a line holds, under it. */
export function Parts({ opens: { isOpen, toggle }, count, children }: { opens: Opens; count: number; children: ReactNode }) {
  return (
    <>
      {isOpen ? <ul className="flex flex-col gap-3 pt-3 pl-10">{children}</ul> : null}
      <div className="flex pt-1.5 pl-10">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={toggle}
          className="flex h-6 items-center gap-1 rounded-md px-1 text-[12px] leading-4 text-muted-foreground outline-none hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
        >
          {isOpen ? "Show less" : `Show all ${count.toLocaleString("en-US")} changes`}
          <OpenChevron open={isOpen} />
        </button>
      </div>
    </>
  );
}

/** A line of its own out of one thing in it, so that it is read and called as if it was alone. */
export const aloneIn = (entry: FilesEntry, thing: ChangedThing): FilesEntry => ({
  ...entry,
  key: lineId(entry, thing),
  title: thing.title,
  happened: thing.happened,
  startedAt: thing.startedAt,
  at: thing.at,
  things: [thing],
  folder: null,
  undo: thing.undo,
});

export function ThingPart({ entry, thing, pointed, openMenu }: LineState & { entry: FilesEntry; thing: ChangedThing }) {
  const { linkTo } = useLineTools();
  const { nodes } = useAgentActivity();
  const alone = useMemo(() => aloneIn(entry, thing), [entry, thing]);
  const { ref, picture, words } = useEntryPicture(alone);
  const mayChange = useMayChange(alone.things);
  const isAtWork = nodes.size > 0 && thing.changes.some(({ nodeId }) => nodes.has(nodeId));
  const undo = useUndoFiles(entry, { thing, isAtWork, mayChange });
  const deeds = useDeeds(entry, { thing, title: words.title, picture, canChange: mayChange, undo });
  const lead = leadOfThing(thing);
  return (
    <li>
      <Line
        ref={ref}
        deeds={deeds}
        pointed={pointed}
        openMenu={openMenu}
        title={words.title}
        isFile={thing.kind === "file" && words.title === thing.name}
        icon={<ThingMark thing={thing} />}
        facts={words.facts}
        at={thing.at}
        picture={picture}
        link={lead && linkTo(lead)}
      />
    </li>
  );
}

/** What an agent did in one go. */
export function TurnPart({ entry, turn, pointed, openMenu }: LineState & { entry: RepoEntry; turn: HistoryRepoChange }) {
  const { linkTo } = useLineTools();
  const { undo, dialog } = useUndoOfTurn(turn, true);
  const link = linkTo(leadToLines(entry, turn));
  const deeds = { id: `${entry.key} ${turn.id}`, open: link, versions: null, maker: null, ask: null, undo };
  useLineDeeds(deeds);
  return (
    <li>
      <Line
        deeds={deeds}
        pointed={pointed}
        openMenu={openMenu}
        title={turn.title === entry.title ? filesWords(turn.files) : turn.title}
        facts={turn.title === entry.title || turn.files === null ? [] : [filesWords(turn.files)]}
        tags={turnTags(turn)}
        at={turn.at}
        picture={null}
        link={link}
      />
      {dialog}
    </li>
  );
}

const filesWords = (files: number | null) => (files === null ? "Changed" : `${files.toLocaleString("en-US")} ${files === 1 ? "file" : "files"} changed`);

/** The lines of a turn, and what became of its Undo. */
export function turnTags({ added, removed, undo }: Pick<HistoryRepoChange, "added" | "removed" | "undo">): ChangeTag[] {
  return [...lineTags(added, removed), ...undoTags(undo)];
}

/** How the work of a line stands, and how much it is where no picture says that. */
export function repoTags({ added, removed, files, pullRequest, undone, turns }: RepoEntry, isCounted: boolean): ChangeTag[] {
  const only = turns.length === 1 ? turns[0]! : null;
  return [
    ...changeTags({ merged: pullRequest?.state === "merged" }),
    ...(isCounted ? [...(files === null ? [] : [{ tone: "blue" as const, text: filesWords(files).replace(" changed", ""), label: filesWords(files) }]), ...lineTags(added, removed)] : []),
    ...undoTags(undone ? "done" : (only?.undo ?? null)),
  ];
}

const lineTags = (added: number | null, removed: number | null) => (added || removed ? changeTags({ changes: { added, removed, files: 0 } }) : []);

function undoTags(undo: HistoryRepoChange["undo"]): ChangeTag[] {
  switch (undo) {
    case "done":
      return [{ tone: "gray", text: "Undone" }];
    case "pending":
      return [{ tone: "gray", text: "Being undone" }];
    case "conflict":
    case "failed":
      return [{ tone: "red", text: "Couldn't undo it" }];
    default:
      return [];
  }
}

/** Undo of a turn: it adds a commit to the branch, so it is asked about first. */
export function useUndoOfTurn(turn: HistoryRepoChange | undefined, isNear: boolean): { undo: Undoing | null; dialog: ReactNode } {
  const { changed } = useLineTools();
  const ability = useTurnUndo(turn, isNear);
  const [asking, setAsking] = useState<UndoAbility | null>(null);
  const undo = ability && (ability.allowed || ability.reason) ? { words: "Undo just this", run: () => setAsking(ability), busy: false, waits: ability.allowed ? null : ability.reason } : null;
  const dialog =
    turn && turn.runId !== null && turn.turn !== null && asking ? (
      <UndoTurnDialog
        target={{ runId: turn.runId, turn: turn.turn, mountId: turn.mountId, repo: turn.repo, branch: turn.branch ?? "its branch", files: turn.files ?? 0 }}
        mode={asking.mode}
        open
        onOpenChange={(open) => {
          if (open) return;
          setAsking(null);
          changed();
        }}
      />
    ) : null;
  return { undo, dialog };
}
