import { isApiError } from "@/lib/http/errors";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isBoolean, useStoredState } from "@/lib/local-storage";
import { at, idFromSlug } from "@/lib/links";
import { onboardingStateQuery } from "./api";
import { DoneDisc, WaitingDisc } from "./frame";
import { setupRows, timerLabel, type SetupRow } from "./first-result-rows";

/**
 * W61's right column, beside the chat with the agent's "what I learned" message: "Email to first
 * answer" and what onboarding set up. It shows while that chat is open, until closed.
 */
export function FirstResultAside() {
  const { workspace } = useActiveWorkspace();
  const search = useSearch({ strict: false }) as { chat?: string };
  const params = useParams({ strict: false }) as { chat?: string };
  // Onboarding is the owners' and admins' (members get 403), and only theirs to see. A workspace
  // made without it (a demo, an invited one) answers 404 for good: remembered, so it isn't asked
  // on every load.
  const [noOnboarding, setNoOnboarding] = useStoredState(`otterflo.onboarding.none.${workspace.id}`, false, isBoolean);
  const state = useQuery({ ...onboardingStateQuery(workspace.role === "member" || noOnboarding ? null : workspace.id), retry: false, staleTime: 10_000 });
  useEffect(() => {
    if (isApiError(state.error, "not_found")) setNoOnboarding(true);
  }, [state.error, setNoOnboarding]);
  const [closed, setClosed] = useStoredState(`otterflo.onboarding.first-result.${workspace.id}.closed`, false, isBoolean);
  const now = useNow(Boolean(state.data && !state.data.timer.firstAnswerAt && state.data.firstResult.chatId));

  const data = state.data;
  const chatId = search.chat ?? idFromSlug(params.chat);
  if (!data || closed) return null;
  const firstChat = data.firstResult.chatId;
  // Beside the first answer's chat, which can open before setup ends; without one (no model),
  // on the files page once setup is done.
  if (firstChat ? chatId !== firstChat : !data.finishedAt || chatId !== null) return null;

  const rows = setupRows(data);
  const running = !data.timer.firstAnswerAt && Boolean(firstChat);
  // Without a model there is no first answer yet, so the clock doesn't run.
  const skipped = !firstChat && !data.timer.firstAnswerAt;
  return (
    <aside aria-label="Your setup" className="flex w-72.5 shrink-0 flex-col border-l border-border bg-background max-xl:hidden">
      <div className="flex flex-col gap-0.5 border-b border-border px-4 pt-4 pb-3.5">
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">Email to first answer</span>
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Close setup" onClick={() => setClosed(true)} />}>
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
            </TooltipTrigger>
            <TooltipContent>Close</TooltipContent>
          </Tooltip>
        </div>
        {skipped ? (
          <span className="flex h-8.5 items-center text-sm text-muted-foreground">Starts once a model is added</span>
        ) : (
          <div className="flex items-baseline gap-1.5">
            <span className={cn("text-[28px] leading-8.5 font-semibold tracking-[-0.02em] tabular-nums", running && "text-muted-foreground")}>
              {timerLabel(data.timer, now)}
            </span>
            <span className="text-xs text-muted-foreground">min:sec</span>
            {running ? <Spinner className="ml-1 size-3.5 self-center" /> : null}
          </div>
        )}
      </div>
      <div className="flex flex-col p-2">
        <div className="flex items-center justify-between px-2 pt-1 pb-1.5">
          <h2 className="text-sm font-semibold">Setup</h2>
          {!data.finishedAt ? (
            <Link to="/onboarding" className="text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
              Back to setup
            </Link>
          ) : null}
        </div>
        <ul className="flex flex-col">
          {rows.map((row) => (
            <Row key={row.key} row={row} />
          ))}
        </ul>
      </div>
    </aside>
  );
}

function Row({ row }: { row: SetupRow }) {
  return (
    <li className={cn("flex h-7.5 shrink-0 items-center gap-2 rounded-md px-2", row.state === "running" && "bg-agent-tint")}>
      {row.state === "done" ? <DoneDisc size={14} /> : row.state === "running" ? <Spinner className="size-3.5" /> : <WaitingDisc size={14} />}
      <span className={cn("min-w-0 flex-1 truncate text-sm", row.state === "running" ? "text-agent-foreground" : row.state === "open" ? "text-muted-foreground" : "")}>
        {row.label}
      </span>
      {row.link ? (
        <Link {...(row.link.page === "onboarding" ? { to: "/onboarding" } : at.settings(row.link.page))} className="shrink-0 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
          {row.link.label}
        </Link>
      ) : row.detail ? (
        <span className={cn("shrink-0 text-xs", row.state === "running" ? "text-agent-foreground" : "text-muted-foreground")}>{row.detail}</span>
      ) : null}
    </li>
  );
}

/** The clock, ticking each second while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
}
