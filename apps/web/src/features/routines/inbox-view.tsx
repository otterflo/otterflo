import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { Cancel01Icon, Clock01Icon, HugeiconsIcon, PauseIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { useNow } from "@/lib/use-now";
import { firstName } from "@/features/chats/format";
import { ItemBody, ItemFooter, ItemSheet } from "@/features/inbox/item-page";
import { MainAnswer, OtherAnswer, useAnswer } from "@/features/inbox/item-parts";
import type { InboxViewProps } from "@/features/inbox/rows";
import { firingsQuery, ownerLeftRefusal, routineKeys, routineQuery, routinesApi, useStoreRoutine } from "./api";
import { nextTimes } from "./cron";
import { canResume, canTakeOver, rowTime, whenLabel } from "./display";
import type { RoutineNoticeRow } from "./notices";
import type { Firing, Routine } from "./types";

/*
 * A routine paused by itself: what happened, the runs that failed, and what to do about it. Resume or,
 * when its owner left, Take over (⌘↵), and Done, which leaves it paused (⌘⌫ beside one of those).
 */
export function RoutineNoticeView({ item: { notice }, line, handled, onAnswered }: InboxViewProps<RoutineNoticeRow>) {
  const { me, workspace } = useActiveWorkspace();
  const client = useQueryClient();
  const store = useStoreRoutine(workspace.id);
  const { answer, state } = useAnswer(onAnswered);
  // As it is now: somebody may have resumed or deleted it since.
  const { data: routine, error } = useQuery({ ...routineQuery(workspace.id, notice.routine.id), refetchInterval: false });
  const firings = useQuery({ ...firingsQuery(workspace.id, notice.routine.id), enabled: notice.reason === "failures", refetchInterval: false }).data ?? [];
  const gone = isApiError(error) && error.status === 404;
  const ownerLeft = notice.reason === "owner_left";
  const mayTakeOver = ownerLeft && routine !== undefined && canTakeOver(routine, { userId: me.user.id, role: workspace.role });
  const mayResume = !ownerLeft && routine !== undefined && canResume(routine);

  const markDone = () => routinesApi.markNoticesDone(workspace.id, { noticeIds: [notice.id] });
  const settled = () => void client.invalidateQueries({ queryKey: routineKeys.notices(workspace.id) });
  const change = async (call: Promise<Routine>, says: (changed: Routine) => [string, string]) => {
    const changed = await call;
    await markDone().catch(() => undefined);
    store(changed);
    const [words, description] = says(changed);
    toast.success(words, { description });
  };
  const resume = () =>
    void answer("resume", () => change(routinesApi.resume(notice.routine.id), ({ name }) => [`${name} resumed`, "It waits for its next trigger."]), {
      failed: "Couldn't resume",
      why: (refused) => (ownerLeftRefusal(refused) ? "Its owner left. Take it over to keep it running." : null),
      settled,
    });
  const takeOver = () =>
    void answer("take over", () => change(routinesApi.takeOver(notice.routine.id), ({ name }) => [`${name} is yours now`, "It stays paused until you resume it."]), {
      failed: "Couldn't take it over",
      settled,
    });
  const done = () => void answer("done", markDone, { failed: "Couldn't mark it done", settled });

  const { owner } = notice.routine;
  const about = [
    routine?.folder.name,
    ownerLeft ? `${owner.name} left ${workspace.name}` : owner.userId === me.user.id ? "You own it" : `${firstName(owner.name)} owns it`,
    routine?.agent.name,
  ];
  const note = gone
    ? null
    : routine?.state === "active"
      ? "It's running again."
      : mayTakeOver
        ? "Taking over makes it act for you. It stays paused until you resume it."
        : mayResume
          ? "Resume waits for the next trigger. Missed runs aren't made up for."
          : null;

  return (
    <ItemBody title={line.title} detail={about.filter(Boolean).join(" · ")}>
      <ItemSheet>
        <p className="text-base leading-[26px] wrap-anywhere text-foreground">{gone ? "This routine was deleted." : notice.message}</p>
        {notice.reason === "failures" && routine ? <WhatHappened routine={routine} firings={firings} /> : null}
        <ItemFooter note={note} opens={!gone}>
          {mayTakeOver && !handled ? (
            <MainAnswer {...state("take over")} onClick={takeOver}>
              Take over
            </MainAnswer>
          ) : mayResume && !handled ? (
            <MainAnswer {...state("resume")} onClick={resume}>
              Resume
            </MainAnswer>
          ) : null}
          {mayTakeOver || mayResume ? (
            <OtherAnswer variant="ghost" shortcut="mod+backspace" {...state("done")} onClick={done}>
              Done
            </OtherAnswer>
          ) : (
            <MainAnswer {...state("done")} onClick={done}>
              Done
            </MainAnswer>
          )}
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}

/** The runs that failed, when it paused, and when it would run next. */
function WhatHappened({ routine, firings }: { routine: Routine; firings: readonly Firing[] }) {
  const now = useNow();
  const failed = firings
    .filter((firing) => firing.status === "failed_to_start" || firing.run?.status === "failed")
    .slice(0, 3)
    .reverse();
  if (failed.length === 0) return null;
  const next = routine.triggers.flatMap((trigger) => (trigger.kind === "schedule" ? nextTimes(trigger.cron, trigger.timeZone, now, 1) : [])).sort((a, b) => a.getTime() - b.getTime())[0];
  const steps: Array<{ key: string; label: string; what: "failed" | "paused" | "waits" }> = [
    ...failed.map((firing) => ({ key: firing.id, label: rowTime(firing.receivedAt, now), what: "failed" as const })),
    ...(routine.pausedAt ? [{ key: "paused", label: `Paused ${whenLabel(routine.pausedAt, now).replace(/^today /, "")}`, what: "paused" as const }] : []),
    ...(next ? [{ key: "next", label: `${whenLabel(next.toISOString(), now, { capital: true })} waits`, what: "waits" as const }] : []),
  ];
  return (
    <ol aria-label="What happened" className="flex min-w-0 flex-wrap gap-x-5 gap-y-2 text-xs">
      {steps.map(({ key, label, what }) => (
        <li key={key} className={cn("flex items-center gap-1.5 whitespace-nowrap", what === "failed" ? "text-foreground" : "text-muted-foreground")}>
          <HugeiconsIcon
            icon={what === "failed" ? Cancel01Icon : what === "paused" ? PauseIcon : Clock01Icon}
            strokeWidth={2}
            aria-hidden
            className={cn("size-3.5 shrink-0", what === "failed" && "text-destructive")}
          />
          {what === "failed" ? <span className="sr-only">Failed </span> : null}
          {label}
        </li>
      ))}
    </ol>
  );
}
