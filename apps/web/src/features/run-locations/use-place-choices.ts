import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { placesQuery, runLocationSettingsQuery, runOrderQuery } from "./api";
import { placeChoices, routinePlaces, type PlaceChoices } from "./choices";

/**
 * The places a person could send an agent's run to, with their run order filled in, for the
 * pickers (`placeChoices`). Null until both load, and on an API without run locations: the
 * pickers then keep their own runners and Macs. `blockMac`: why this run can't go to a Mac.
 */
export function usePlaceChoices(
  workspaceId: string,
  agentId: string | null | undefined,
  options: { enabled?: boolean; blockMac?: string | null; routine?: boolean } = {},
): {
  choices: PlaceChoices | null;
  loaded: boolean;
  /** These are this agent's own places and what fills them in, or the API has said it has none: a pick settled with them stays. */
  settled: boolean;
} {
  const enabled = options.enabled !== false && Boolean(agentId);
  // Another agent keeps the last agent's places on screen until its own load, so the rows don't jump.
  const places = useQuery({ ...placesQuery(workspaceId, agentId ?? null), enabled, retry: false, refetchInterval: 30_000, placeholderData: keepPreviousData });
  const order = useQuery({ ...runOrderQuery(workspaceId), enabled: enabled && !options.routine, retry: false, staleTime: 15_000 });
  const settings = useQuery({ ...runLocationSettingsQuery(workspaceId), enabled: enabled && Boolean(options.routine), retry: false, staleTime: 60_000 });
  const choices = useMemo(() => {
    if (options.routine) {
      return routinePlaces(placeChoices(places.data, { order: [], whenItCosts: "wait", whenAway: "move", moveAfterSeconds: 120 }), settings.data?.otterfloStarts);
    }
    return placeChoices(places.data, order.data, { blockMac: options.blockMac });
  }, [places.data, order.data, settings.data, options.blockMac, options.routine]);
  const loaded = !enabled || places.isSuccess || places.isError;
  const settled = !enabled || (places.isFetched && (options.routine ? settings : order).isFetched);
  return { choices: places.isError ? null : choices, loaded, settled };
}
