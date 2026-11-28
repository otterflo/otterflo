import { QueryClientContext } from "@tanstack/react-query";
import { Fragment, useContext } from "react";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { ConnectIcon, DatabaseIcon, Folder01Icon, HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { queryKeys } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { teamIconFor } from "@/lib/teams/team-icons";
import { hiddenPlaces, hiddenReason, type HiddenPlace } from "./hidden-text";

/*
 * The hidden parts of a shared chat (W28; contracts/chat-sharing.md, "Hidden parts"): what the
 * reader learns about a part they can't see, which is where it came from and nothing more. A
 * folder shows as its team's square, a data source as a database mark, an app account as the
 * Plugins mark.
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

/** A folder's team square (by the folder's name), or a data source's or an app account's mark. 12px, as in running text. */
export function PlaceMark({ place, size = 12 }: { place: HiddenPlace; size?: 12 | 20 }) {
  const teams = useLoadedTeams();
  if (place.kind === "dataSource" || place.kind === "plugin") {
    return (
      <span
        aria-hidden
        className={cn(
          "inline-flex shrink-0 items-center justify-center border border-border bg-muted text-muted-foreground",
          size === 12 ? "size-3 rounded-[3px]" : "size-5 rounded-[5px]",
        )}
      >
        <HugeiconsIcon icon={place.kind === "plugin" ? ConnectIcon : DatabaseIcon} strokeWidth={2.25} className={size === 12 ? "size-2" : "size-3"} />
      </span>
    );
  }
  const team = teams?.find((item) => item.name.toLowerCase() === place.name.toLowerCase());
  if (!team) {
    return (
      <span
        aria-hidden
        className={cn(
          "inline-flex shrink-0 items-center justify-center border border-border bg-muted text-muted-foreground",
          size === 12 ? "size-3 rounded-[3px]" : "size-5 rounded-[5px]",
        )}
      >
        <HugeiconsIcon icon={Folder01Icon} strokeWidth={2.25} className={size === 12 ? "size-2" : "size-3"} />
      </span>
    );
  }
  return <TeamSquare color={team.color} icon={teamIconFor(team)} size={size} />;
}

/**
 * A place in running text: its mark and its name. `boxed` sets it on a small chip (on a gray
 * ground). A step Otterflo couldn't place has none to show: its lead says so (hiddenStepsLead).
 */
export function PlaceChip({ place, boxed = false, className }: { place: HiddenPlace; boxed?: boolean; className?: string }) {
  if (place.kind === "unplaced") return null;
  return (
    <span
      className={cn(
        "inline-flex min-w-0 shrink-0 items-center gap-1.5",
        boxed && "h-5 gap-1 rounded-sm border border-border bg-background pr-1.5 pl-1",
        className,
      )}
    >
      <PlaceMark place={place} />
      <span className={cn("truncate font-medium text-foreground", boxed && "text-xs")}>{place.name}</span>
    </span>
  );
}

/** Places one after another: "[Customer data]", "[Finance] and [Larkspur]". */
export function PlaceList({ places, boxed = false }: { places: readonly HiddenPlace[]; boxed?: boolean }) {
  return (
    <>
      {places.map((place, index) => (
        <Fragment key={`${place.kind}:${place.name}`}>
          {index > 0 && index === places.length - 1 ? <span className="shrink-0 text-muted-foreground">and</span> : null}
          {index < places.length - 2 ? (
            // The comma hugs its place: on its own, the row's gap would set it apart on both sides.
            <span className="inline-flex shrink-0 items-center">
              <PlaceChip place={place} boxed={boxed} />
              <span className="text-muted-foreground">,</span>
            </span>
          ) : (
            <PlaceChip place={place} boxed={boxed} />
          )}
        </Fragment>
      ))}
    </>
  );
}

/**
 * An agent's answer, or an approval card, the reader can't see (W28): "Answer hidden. It used
 * [Customer data] which you can't open."
 */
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
  const reason = hiddenReason(places);
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border bg-muted px-3 py-2 text-sm">
      <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="shrink-0 font-medium text-foreground">{label}</span>
      <span className="shrink-0 text-muted-foreground">{reason.lead}</span>
      <PlaceList places={places} boxed />
      {reason.tail ? <span className="text-muted-foreground">{reason.tail.replace(/^, /, "")}</span> : null}
    </div>
  );
}

/** A part of a shared chat the reader can't see: an agent's message or an approval card. */
export function HiddenLine({
  sources,
  dataSources,
  plugins,
}: {
  sources: readonly string[] | undefined;
  dataSources?: readonly string[] | undefined;
  plugins?: readonly string[] | undefined;
}) {
  return <HiddenAnswer sources={sources} dataSources={dataSources} plugins={plugins} />;
}
