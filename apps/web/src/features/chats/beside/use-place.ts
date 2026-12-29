import { useMemo, useSyncExternalStore } from "react";
import { useRouterState } from "@tanstack/react-router";
import { filesStore } from "@/features/files/files-store";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useColumn } from "./column";
import { addressOf, placeOf, type Place } from "./place";

/** The place on screen, from the address; it draws again only when the place itself changes. */
export function usePlace(): Place {
  const { workspace } = useActiveWorkspace();
  const files = filesStore(workspace.id);
  const { homeShows } = useColumn();
  const hasTab = useSyncExternalStore(files.subscribe, () => files.getSnapshot().tabs.active !== null, () => false);
  const place = useRouterState({ select: (state) => JSON.stringify(placeOf(addressOf(state.matches), hasTab || homeShows)) });
  return useMemo(() => JSON.parse(place) as Place, [place]);
}
