import { QueryClientContext } from "@tanstack/react-query";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { DatabaseTile } from "@/features/sources/source-bits";
import { Fragment, useContext } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { queryKeys } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { hiddenPlaces, hiddenReason, type HiddenPlace } from "./hidden-text";

/*
 * The hidden parts of a shared chat (contracts/chat-sharing.md, "Hidden parts"): what the
 * reader learns about a part they can't see, which is where it came from and nothing more. A
 * folder shows as its team's icon, a data source as a database, an app account as Plugins.
 */

/**
 * The workspace's teams as the app has them loaded (the chat panel keeps them warm), read from the
 * cache so a mark draws anywhere, a test or a page outside the app frame included.
 */
function useLoadedTeams(): readonly Team[] | undefined {
  const active = useContext(ActiveWorkspaceContext);
  const client = useContext(QueryClientContext);
  return active && client ? client.getQueryData<Team[]>(queryKeys.teams(active.workspace.id)) : undefined;
}

/** A team folder's icon (by the folder's name), or a data source's or an app account's. 12px, as in running text. */
export function PlaceMark({ place, size = 12 }: { place: HiddenPlace; size?: 12 | 20 }) {
  const teams = useLoadedTeams();
  if (place.kind === "dataSource") return <DatabaseTile size={size} />;
  if (place.kind === "plugin") return <ColorIcon name="plugins" size={size} />;
  const team = teams?.find((item) => item.name.toLowerCase() === place.name.toLowerCase());
  return team ? <TeamFolderSquare team={team} size={size} /> : <ColorIcon name="folder" size={size} />;
}

/**
 * A place in running text: its mark and its name. A step Otterflo couldn't place has none to show: its
 * lead says so (hiddenStepsLead).
 */
export function PlaceChip({ place, className }: { place: HiddenPlace; className?: string }) {
  if (place.kind === "unplaced") return null;
  return (
    <span className={cn("inline-flex min-w-0 shrink-0 items-center gap-1.5 align-top", className)}>
      <PlaceMark place={place} />
      <span dir="auto" className="truncate font-medium text-foreground">
        {place.name}
      </span>
    </span>
  );
}

/** Places one after another, in a row or in running text: "[Customer data]", "[Finance] and [Larkspur]". */
export function PlaceList({ places }: { places: readonly HiddenPlace[] }) {
  return (
    <>
      {places.map((place, index) => (
        <Fragment key={`${place.kind}:${place.name}`}>
          {index > 0 ? " " : null}
          {index > 0 && index === places.length - 1 ? (
            <>
              <span className="shrink-0 text-muted-foreground">and</span>{" "}
            </>
          ) : null}
          {index < places.length - 2 ? (
            // The comma hugs its place: on its own, the row's gap would set it apart on both sides.
            <span className="inline-flex max-w-full min-w-0 items-center align-top">
              <PlaceChip place={place} className="shrink" />
              <span className="text-muted-foreground">,</span>
            </span>
          ) : (
            <PlaceChip place={place} className="max-w-full shrink" />
          )}
        </Fragment>
      ))}
    </>
  );
}

/** An agent's answer the reader can't see, quietly: "Answer hidden. It used [Customer data] which you can't open". */
export function HiddenAnswer({
  sources,
  dataSources,
  plugins,
  label = "Answer hidden",
}: {
  sources: readonly string[] | undefined;
  dataSources?: readonly string[] | undefined;
  plugins?: readonly string[] | undefined;
  label?: string;
}) {
  const places = hiddenPlaces(sources, dataSources, plugins);
  const { lead, tail } = hiddenReason(places);
  return (
    <div data-hidden="" className="flex min-w-0 items-start gap-2 text-sm text-muted-foreground">
      <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 flex-1">
        <span className="font-medium text-foreground">{label}.</span> {lead} <PlaceList places={places} />
        {tail ? `${tail.startsWith(",") ? "" : " "}${tail}` : null}
      </p>
    </div>
  );
}
