import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { type AgentSession, type SessionTarget, sessionKeys, sessionQuery } from "./api";
import { MARKER_LABELS, markerOf } from "./session-state";

/*
 * An agent's session in a chat or a task, and the one mark a header has for it: that it is on its way
 * back, so nothing happens yet. How it rests, and since when, stands in the ··· menu beside Start fresh.
 */

/** The caller's session there, asked again when `activity` changes (a run started or ended). */
export function useSession(target: SessionTarget | null, activity?: string | null) {
  const queryClient = useQueryClient();
  const query = useQuery({
    ...sessionQuery(target ?? { kind: "chat", chatId: "" }),
    enabled: target !== null,
  });
  const seen = useRef(activity);
  useEffect(() => {
    if (!target || seen.current === activity) return;
    seen.current = activity;
    void queryClient.invalidateQueries({ queryKey: sessionKeys.of(target) });
  }, [activity, target, queryClient]);
  return target ? (query.data ?? null) : null;
}

/** Nothing unless the session is on its way back. `compact`: the sign alone, its words in the tooltip and its name. */
export function SessionMarkerView({ session, working = false, compact = false }: { session: AgentSession | null; working?: boolean; compact?: boolean }) {
  if (markerOf(session, working) !== "resuming") return null;
  const sign = <Spinner variant="current" aria-hidden aria-label={undefined} role={undefined} className="size-3.5 text-muted-foreground" />;
  if (!compact) {
    return (
      <span role="status" className="flex h-5.5 shrink-0 items-center gap-1.5 px-1.5 text-xs leading-4 text-muted-foreground">
        {sign}
        {MARKER_LABELS.resuming}
      </span>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger render={<span role="status" tabIndex={0} aria-label="Resuming: Picking up where it left off." className="flex size-7 shrink-0 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:bg-accent" />}>{sign}</TooltipTrigger>
      <TooltipContent side="bottom">Picking up where it left off</TooltipContent>
    </Tooltip>
  );
}
