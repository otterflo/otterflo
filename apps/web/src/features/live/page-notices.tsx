import { useSyncExternalStore } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@otterflo/ui/components/alert";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { CloudOffIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { firstName } from "./follow";
import type { PageRoom, PageRoomSnapshot, RoomPerson } from "./page-room";

/*
 * What a live page says about itself (W143e): reconnecting or offline under the header (a plain
 * spinner, never the sea), the raw text read only while someone else edits the page, and the
 * conflict bar for text the room's new document doesn't have.
 */

const noSubscribe = () => () => {};
const NOBODY: readonly RoomPerson[] = [];

/** Everyone else in the page's room. */
export function useRoomPeople(room: PageRoom | null | undefined): readonly RoomPerson[] {
  return useSyncExternalStore(room?.subscribePeople ?? noSubscribe, () => room?.getPeople() ?? NOBODY);
}

/** "Reconnecting… your edits are kept here and merge when you're back", or offline. */
export function LiveConnectionNotice({ snapshot, className }: { snapshot: PageRoomSnapshot; className?: string }) {
  if (snapshot.phase !== "offline") return null;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return (
    <div role="status" className={`flex h-[34px] shrink-0 items-center gap-2 border-y border-border bg-muted text-sm text-foreground ${className ?? ""}`}>
      {offline ? (
        <>
          <HugeiconsIcon icon={CloudOffIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
          Offline. <span className="text-muted-foreground">Your edits will sync when you're back.</span>
        </>
      ) : (
        <>
          <Spinner variant="current" className="size-3.5 text-muted-foreground" aria-hidden />
          Reconnecting… <span className="text-muted-foreground">your edits are kept here and merge when you're back</span>
        </>
      )}
    </div>
  );
}

/** The raw text is read only while someone else is in the page (contracts/live.md, "Raw source"). */
export function SourceReadOnlyNotice({ people, onSwitch, className }: { people: readonly RoomPerson[]; onSwitch: () => void; className?: string }) {
  if (people.length === 0) return null;
  const first = people[0]!;
  const who = people.length === 1 ? first.name : `${firstName(first.name)} and ${people.length - 1} more`;
  return (
    <div role="status" className={`flex min-h-[34px] shrink-0 items-center gap-2 border-y border-border bg-muted py-1 text-sm text-foreground ${className ?? ""}`}>
      <span className="min-w-0 flex-1">
        {who} {people.length === 1 ? "is" : "are"} editing this page. <span className="text-muted-foreground">Switch to the page to edit together.</span>
      </span>
      <Button size="sm" variant="outline" onClick={onSwitch}>
        Switch to the page
      </Button>
    </div>
  );
}

/** The conflict bar for text kept after the room's document changed while this tab was away. */
export function LiveDraftBar({ room, className }: { room: PageRoom; className?: string }) {
  return (
    <div className={className}>
      <Alert variant="warning" className="pr-56">
        <AlertTitle>This page changed while you were away</AlertTitle>
        <AlertDescription>Your changes aren't on it.</AlertDescription>
        <AlertAction className="flex gap-1.5">
          <Button size="sm" variant="outline" onClick={() => room.dropDraft()}>
            Show theirs
          </Button>
          <Button size="sm" variant="outline" onClick={() => room.keepDraft()}>
            Keep mine
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}
