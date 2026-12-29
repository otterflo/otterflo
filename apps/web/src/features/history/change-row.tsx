import { memo, useEffect, type ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import type { ChangeEntry, FilesEntry, RepoEntry, RoutineEntry } from "@/features/changes/change-entries";
import { ChangeFace } from "@/features/changes/thing-history";
import { useEntryPicture } from "@/features/changes/use-change-picture";
import { useRoutines } from "@/features/routines/use-routines";
import { isRunning, makerWords, useDeeds, useMayChange, useUndoFiles } from "./deeds";
import { leadOf, leadOfMaker } from "./leads";
import { Line, type LineState } from "./line";
import { Parts, repoTags, ThingPart, TurnPart, useOpens, useUndoOfTurn } from "./parts";
import { EntryMark } from "./thing-mark";
import { useLineTools } from "./tools";
import { useUndoRoutine } from "./undo-others";

interface RowProps<Entry extends ChangeEntry> extends LineState {
  entry: Entry;
  /** An agent is in one of its files right now. */
  isAtWork?: boolean;
  /** It was read, for a line that waits for that. */
  onRead?: () => void;
}

/** One change in History, read once it comes near the screen. */
export const ChangeRow = memo(function ChangeRow({ entry, ...row }: RowProps<ChangeEntry>) {
  switch (entry.kind) {
    case "files":
      return <FilesRow entry={entry} {...row} />;
    case "repo":
      return <RepoRow entry={entry} {...row} />;
    case "routine":
      return <RoutineRow entry={entry} {...row} />;
  }
});

/** Files, designs, skills and folders. */
function FilesRow({ entry, isAtWork = false, onRead, ...state }: RowProps<FilesEntry>) {
  const { places } = useLineTools();
  const look = useRead(entry, onRead);
  const mayChange = useMayChange(entry.things);
  const undo = useUndoFiles(entry, { isAtWork, mayChange });
  const { title } = look.words;
  const deeds = useDeeds(entry, { title, picture: look.picture, canChange: mayChange, undo });
  const only = entry.things.length === 1 ? entry.things[0]! : null;
  const opens = useOpens(entry.key, entry.things.length);
  const line = (
    <Line
      {...state}
      {...drawn(look)}
      picture={opens?.isOpen ? null : look.picture}
      opens={opens}
      deeds={deeds}
      face={<Who entry={entry} />}
      working={isAtWork && isRunning(entry) ? `${entry.by.agent?.name ?? "An agent"} is working on this` : null}
      // Its end says what it is, so without room for all of a name it is cut in the middle.
      isFile={only?.kind === "file" && title === only.name}
      icon={<EntryMark entry={entry} />}
      facts={[...look.words.facts, <Maker key="by" entry={entry} />]}
      place={places.ofRoot(entry.rootId)}
      at={entry.at}
      link={useLead(entry)}
    />
  );
  if (!opens) return line;
  return (
    <>
      {line}
      <Parts opens={opens} count={entry.things.length}>
        {entry.things.map((thing) => (
          <ThingPart key={thing.nodeId} entry={entry} thing={thing} {...state} />
        ))}
      </Parts>
    </>
  );
}

/** What an agent did in a repository that day. */
function RepoRow({ entry, isAtWork: _, onRead, ...state }: RowProps<RepoEntry>) {
  const { places, canWrite, rootOfTeam } = useLineTools();
  const look = useRead(entry, onRead);
  const rootId = rootOfTeam(entry.teamId);
  const canChange = rootId !== null && canWrite(rootId, entry.nodeId);
  const opens = useOpens(entry.key, entry.turns.length);
  const { undo, dialog } = useUndoOfTurn(opens ? undefined : entry.turns[0], !look.isLoading);
  const deeds = useDeeds(entry, { title: look.words.title, picture: look.picture, canChange, undo });
  const line = (
    <Line
      {...state}
      {...drawn(look)}
      deeds={deeds}
      face={<Who entry={entry} />}
      tags={repoTags(entry, look.picture === null && !look.isLoading)}
      icon={<EntryMark entry={entry} />}
      facts={[...look.words.facts, <Maker key="by" entry={entry} />]}
      place={places.ofTeam(entry.teamId)}
      at={entry.at}
      link={useLead(entry)}
    />
  );
  if (!opens)
    return (
      <>
        {line}
        {dialog}
      </>
    );
  return (
    <>
      {line}
      <Parts opens={opens} count={entry.turns.length}>
        {entry.turns.map((turn) => (
          <TurnPart key={turn.id} entry={entry} turn={turn} {...state} />
        ))}
      </Parts>
    </>
  );
}

function RoutineRow({ entry, isAtWork: _, onRead, ...state }: RowProps<RoutineEntry>) {
  const { places } = useLineTools();
  const look = useRead(entry, onRead);
  const routine = useRoutines().data?.find(({ id }) => id === entry.routine.id);
  const canEdit = routine?.canEdit === true;
  const undo = useUndoRoutine(entry, canEdit);
  const deeds = useDeeds(entry, { title: look.words.title, picture: look.picture, canChange: canEdit, undo });
  return (
    <Line
      {...state}
      {...drawn(look)}
      deeds={deeds}
      face={<Who entry={entry} />}
      icon={<EntryMark entry={entry} />}
      facts={[...look.words.facts, <Maker key="by" entry={entry} />]}
      place={places.ofTeam(entry.teamId)}
      at={entry.at}
      link={useLead(entry)}
    />
  );
}

type Look = ReturnType<typeof useEntryPicture>;

/** Reads what a line is called and shows, and tells the list when it did. */
function useRead(entry: ChangeEntry, onRead: (() => void) | undefined): Look {
  const { wasRead } = useLineTools();
  const look = useEntryPicture(entry);
  const { isLoading } = look;
  useEffect(() => {
    if (isLoading) return;
    wasRead();
    onRead?.();
  }, [isLoading, wasRead, onRead]);
  return look;
}

const drawn = ({ ref, picture, words, isLoading }: Look) => ({ ref, picture, title: words.title, isReading: isLoading });

function useLead(entry: ChangeEntry) {
  const { linkTo } = useLineTools();
  const lead = leadOf(entry);
  return lead && linkTo(lead);
}

const Who = ({ entry }: { entry: ChangeEntry }) => (entry.by.kind === "routine" ? <ColorIcon name="routines" size={28} /> : <ChangeFace by={entry.by} />);

/** Their name, and for a routine and the reader's own chat the way there. */
function Maker({ entry }: { entry: ChangeEntry }): ReactNode {
  const { linkTo } = useLineTools();
  const lead = leadOfMaker(entry);
  if (!lead) return entry.by.text;
  return (
    <a {...linkTo(lead)} title={makerWords(lead)} className="outline-none">
      {entry.by.text}
    </a>
  );
}
