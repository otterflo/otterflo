import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { cn } from "@otterflo/ui/lib/utils";
import { type AgentSession, type SessionTarget, sessionKeys, sessionQuery } from "./api";
import { MARKER_LABELS, markerOf, pausedTooltip } from "./session-state";

/*
 * W118: the session's marker, in the same spot of the chat and task headers. Ready is a green
 * dot, Paused a hollow ring with when it paused on hover, Resuming an indigo spinner. Nothing
 * while there is no session. Kept subtle: 12px, muted.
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

export function SessionMarker({ target, activity, working }: { target: SessionTarget | null; activity?: string | null; working?: boolean }) {
  const session = useSession(target, activity);
  return <SessionMarkerView session={session} working={working} />;
}

/** The marker for a session as loaded (null: none). `working`: a run is going there, so it isn't Ready. */
export function SessionMarkerView({ session, now, working = false }: { session: AgentSession | null; now?: Date; working?: boolean }) {
  const state = markerOf(session, working);
  if (!session || !state) return null;
  if (state === "paused") {
    const tip = pausedTooltip(session, now);
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              tabIndex={0}
              aria-label={`${tip.title}. ${tip.note}`}
              className="flex h-5.5 shrink-0 items-center gap-1.25 rounded-[5px] px-1.5 outline-none hover:bg-accent focus-visible:bg-accent"
            />
          }
        >
          <span aria-hidden className="size-[7px] shrink-0 rounded-full border-[1.5px] border-border-focus" />
          <span className="text-xs leading-4 text-muted-foreground">{MARKER_LABELS.paused}</span>
        </TooltipTrigger>
        {/* Two lines (W118): an ink chip, not the one-line label chip. */}
        <TooltipContent side="bottom" className="h-auto flex-col items-start gap-0.5 px-2.25 py-1.5 font-normal">
          <span className="text-xs leading-4 font-medium text-background">{tip.title}</span>
          <span className="text-xs leading-4 text-background/65">{tip.note}</span>
        </TooltipContent>
      </Tooltip>
    );
  }
  return (
    <span role="status" className="flex h-5.5 shrink-0 items-center gap-1.25 px-1.5">
      {state === "ready" ? (
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />
      ) : (
        <ResumingSpinner />
      )}
      <span className={cn("text-xs leading-4", state === "resuming" ? "font-medium text-primary" : "text-muted-foreground")}>
        {MARKER_LABELS[state]}
      </span>
    </span>
  );
}

/** W118's indigo spinner: a light track and a quarter arc. Agent work stays orange elsewhere. */
function ResumingSpinner() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden className="size-[11px] shrink-0 animate-spin motion-reduce:animate-none">
      <circle cx="12" cy="12" r="9" strokeWidth="3.5" className="stroke-[#D9CCFB] dark:stroke-tint-hover" />
      <path d="M12 3C16.97 3 21 7.03 21 12" strokeWidth="3.5" strokeLinecap="round" className="stroke-primary" />
    </svg>
  );
}
