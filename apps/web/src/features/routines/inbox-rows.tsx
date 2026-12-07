import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowRight01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  HugeiconsIcon,
  InformationCircleIcon,
  Login03Icon,
  PauseIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { clockTime, firstName, isToday, timeAgo } from "@/features/chats/format";
import { defineInboxRows, type InboxNavigate, type InboxOpenItem, type InboxRowProps, type InboxRowsOptions } from "@/features/inbox/rows";
import { errorText, firingsQuery, ownerLeftRefusal, routineKeys, routineQuery, routinesApi, useStoreRoutine } from "./api";
import { RoutineIcon, RoutineTile } from "./bits";
import { nextTimes } from "./cron";
import { rowTime, whenLabel } from "./display";
import { noticeRows, noticeTitle, type RoutineNoticeRow } from "./notices";
import type { Firing, Routine, RoutineNotice } from "./types";

/*
 * Routines in the Inbox (W51): `routine_paused` notices (contracts/routines.md, "Pausing"). After
 * three failed runs in a row its owner gets one, with the failed runs, why the last one failed,
 * and Resume (⌘↵); when its owner leaves, owners and admins get one with Take over (⌘↵); after a
 * take-over or a lost folder, the owner gets one too. Open (O) goes to the routine. Each person
 * marks their own done, and resuming or taking over marks it done.
 */

function startOfToday(): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today.toISOString();
}

function useRoutineNoticeRows(options: InboxRowsOptions) {
  const { workspace } = useActiveWorkspace();
  const since = options.handled === "today" ? startOfToday() : undefined;
  const open = useQuery({
    queryKey: [...routineKeys.notices(workspace.id), "open"],
    queryFn: () => routinesApi.notices(workspace.id, { status: "open" }),
    refetchInterval: options.live ? 15_000 : 60_000,
    retry: false,
  });
  const done = useQuery({
    queryKey: [...routineKeys.notices(workspace.id), "handled", since ?? null],
    queryFn: () => routinesApi.notices(workspace.id, { status: "handled", since }),
    enabled: options.handled !== null,
    retry: false,
  });
  return {
    loaded: open.isSuccess || open.isError,
    needsYou: noticeRows(open.data ?? []).needsYou,
    handled: noticeRows(done.data ?? []).handled,
  };
}

function NoticeRow({ item, selected, handled, onSelect, onOpen, onAnswered }: InboxRowProps<RoutineNoticeRow>) {
  if (selected && !handled) return <NoticeCard row={item} onAnswered={onAnswered} onOpen={onOpen} />;
  const { notice } = item;
  const ownerLeft = notice.reason === "owner_left";
  return (
    <div
      role="listitem"
      data-inbox-key={item.key}
      aria-selected={selected}
      tabIndex={-1}
      onClick={onSelect}
      onDoubleClick={onOpen}
      className={cn("flex h-13.5 shrink-0 cursor-default items-center gap-3 border-b border-border px-4 outline-none", selected ? "bg-muted" : "hover:bg-muted/60")}
    >
      <NoticeMark notice={notice} dim={handled} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className={cn("truncate text-sm", handled ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>{noticeTitle(notice)}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="shrink-0">Routine</span>
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
          <span className="truncate">{notice.message}</span>
        </span>
      </div>
      <span className="flex w-28 shrink-0 justify-end">
        {handled ? (
          <span className="flex items-center gap-1.25 text-xs text-foreground">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-muted-foreground" />
            Marked done
          </span>
        ) : (
          <span className={cn("flex h-4.5 items-center rounded-sm px-1.5 text-2xs font-medium", ownerLeft ? "bg-tint text-tint-foreground" : "bg-warning/10 text-warning")}>
            {ownerLeft ? "Take over" : "Paused"}
          </span>
        )}
      </span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{handled && isToday(item.at) ? clockTime(item.at) : timeAgo(item.at)}</span>
    </div>
  );
}

function NoticeMark({ notice, dim = false }: { notice: RoutineNotice; dim?: boolean }) {
  if (notice.reason === "owner_left") {
    return (
      <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-warning/20 bg-warning/10 text-warning", dim && "opacity-60")}>
        <HugeiconsIcon icon={Login03Icon} strokeWidth={1.75} aria-hidden className="size-4" />
      </span>
    );
  }
  return <RoutineTile paused className={dim ? "opacity-60" : undefined} />;
}

/** The selected notice, open: the failed runs, why, and what to do. */
function NoticeCard({ row, onAnswered, onOpen }: { row: RoutineNoticeRow; onAnswered: () => void; onOpen: () => void }) {
  const { me, workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const store = useStoreRoutine(workspace.id);
  const ref = useRef<HTMLDivElement>(null);
  const { notice } = row;
  const routine = useQuery({ ...routineQuery(workspace.id, notice.routine.id), refetchInterval: false });
  const firings = useQuery({ ...firingsQuery(workspace.id, notice.routine.id), enabled: notice.reason === "failures", refetchInterval: false });
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
  }, []);

  const markDone = () => routinesApi.markNoticesDone(workspace.id, { noticeIds: [notice.id] });
  const settle = () => void queryClient.invalidateQueries({ queryKey: routineKeys.notices(workspace.id) });

  const resume = useMutation({
    mutationFn: async () => {
      const resumed = await routinesApi.resume(notice.routine.id);
      await markDone().catch(() => undefined);
      return resumed;
    },
    onSuccess: (resumed) => {
      store(resumed);
      toast.success(`${resumed.name} resumed`, { description: "It waits for its next trigger." });
      onAnswered();
    },
    onError: (error) => toast.error("Couldn't resume", { description: ownerLeftRefusal(error) ? "Its owner left. Take it over to keep it running." : errorText(error) }),
    onSettled: settle,
  });
  const takeOver = useMutation({
    mutationFn: async () => {
      const taken = await routinesApi.takeOver(notice.routine.id);
      await markDone().catch(() => undefined);
      return taken;
    },
    onSuccess: (taken) => {
      store(taken);
      toast.success(`${taken.name} is yours now`, { description: "It stays paused until you resume it." });
      onAnswered();
    },
    onError: (error) => toast.error("Couldn't take it over", { description: errorText(error) }),
    onSettled: settle,
  });
  const done = useMutation({
    mutationFn: markDone,
    onSuccess: () => onAnswered(),
    onError: (error) => toast.error("Couldn't mark it done", { description: errorText(error) }),
    onSettled: settle,
  });

  const current: Routine | undefined = routine.data;
  const gone = routine.isError;
  const ownerLeft = notice.reason === "owner_left";
  const admin = workspace.role === "owner" || workspace.role === "admin";
  const mayTakeOver = ownerLeft && admin && current?.owner.userId !== me.user.id;
  const mayResume = !ownerLeft && current?.canManage && current.state === "paused";
  const alreadyActive = current?.state === "active";
  const busy = resume.isPending || takeOver.isPending || done.isPending;
  const sub = ownerLeft
    ? `${current?.folder.name ?? "Routine"} · ${notice.routine.owner.name} left ${workspace.name} · you're ${workspace.role === "owner" ? "an owner" : "an admin"}`
    : `${current?.folder.name ?? "Routine"} · ${notice.routine.owner.userId === me.user.id ? "you own it" : `${firstName(notice.routine.owner.name)} owns it`}${current ? ` · ${current.agent.name}` : ""}`;

  return (
    <ShortcutScope ref={ref} role="listitem" data-inbox-key={row.key} aria-selected className="flex shrink-0 items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <NoticeMark notice={notice} />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{noticeTitle(notice)}</span>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(notice.createdAt)}</span>
          </div>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="shrink-0">Routine</span>
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{sub}</span>
          </span>
        </div>
        {notice.reason === "failures" && current ? <FailureTimeline routine={current} firings={firings.data ?? []} /> : null}
        <div className="rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground">{gone ? "This routine was deleted." : notice.message}</div>
        <div className="flex items-center gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">
              {alreadyActive
                ? "It's running again."
                : ownerLeft
                  ? "Taking over makes it act for you; it stays paused until you resume it."
                  : "Resume waits for the next trigger. Missed firings are not replayed."}
            </span>
          </span>
          {!gone ? (
            <Button variant="ghost" shortcut="o" onClick={onOpen} disabled={busy}>
              Open
            </Button>
          ) : null}
          {mayTakeOver ? (
            <>
              <Button variant="ghost" shortcut="mod+backspace" loading={done.isPending} disabled={busy} onClick={() => done.mutate()}>
                Done
              </Button>
              <Button shortcut="mod+enter" loading={takeOver.isPending} disabled={busy} onClick={() => takeOver.mutate()}>
                Take over
              </Button>
            </>
          ) : mayResume ? (
            <>
              <Button variant="ghost" shortcut="mod+backspace" loading={done.isPending} disabled={busy} onClick={() => done.mutate()}>
                Done
              </Button>
              <Button shortcut="mod+enter" loading={resume.isPending} disabled={busy} onClick={() => resume.mutate()}>
                Resume
              </Button>
            </>
          ) : (
            <Button shortcut="mod+enter" loading={done.isPending} disabled={busy} onClick={() => done.mutate()}>
              Done
            </Button>
          )}
        </div>
      </div>
    </ShortcutScope>
  );
}

/** The failed runs that paused it, the pause, and when it would run next once resumed (W51). */
function FailureTimeline({ routine, firings }: { routine: Routine; firings: readonly Firing[] }) {
  const now = new Date();
  const failed = firings
    .filter((firing) => firing.status === "failed_to_start" || firing.run?.status === "failed")
    .slice(0, 3)
    .reverse();
  if (failed.length === 0) return null;
  const next = routine.triggers.flatMap((trigger) => (trigger.kind === "schedule" ? nextTimes(trigger.cron, trigger.timeZone, now, 1) : [])).sort((a, b) => a.getTime() - b.getTime())[0];
  const steps: Array<{ key: string; label: string; tone: "fail" | "pause" | "wait" }> = [
    ...failed.map((firing) => ({ key: firing.id, label: rowTime(firing.receivedAt, now), tone: "fail" as const })),
    { key: "paused", label: `Paused ${routine.pausedAt ? whenLabel(routine.pausedAt, now).replace(/^today /, "") : ""}`.trim(), tone: "pause" as const },
    ...(next ? [{ key: "next", label: `${whenLabel(next.toISOString(), now, { capital: true })} waits`, tone: "wait" as const }] : []),
  ];
  return (
    <ol aria-label="What happened" className="flex items-start rounded-md border border-border bg-background px-4 pt-3 pb-2.5">
      {steps.map((step, index) => (
        <li key={step.key} className="flex flex-1 items-start">
          <span className="flex flex-col items-center gap-1.5">
            <span
              className={cn(
                "flex size-5 items-center justify-center rounded-full",
                step.tone === "fail" ? "bg-destructive/12 text-destructive" : step.tone === "pause" ? "bg-warning/14 text-warning" : "border border-dashed border-border-focus text-muted-foreground",
              )}
            >
              <HugeiconsIcon icon={step.tone === "fail" ? Cancel01Icon : step.tone === "pause" ? PauseIcon : Clock01Icon} strokeWidth={2.25} aria-hidden className="size-3" />
            </span>
            <span className={cn("text-xs whitespace-nowrap", step.tone === "pause" ? "font-medium text-warning" : step.tone === "wait" ? "text-muted-foreground" : "text-foreground")}>{step.label}</span>
          </span>
          {index < steps.length - 1 ? (
            <span aria-hidden className={cn("mx-2 mt-2.5 h-px flex-1", steps[index + 1]!.tone === "wait" ? "border-t border-dashed border-border-focus" : "bg-border-focus")} />
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** Routines' row kind in the Inbox (features/inbox/row-registry.ts), filtered under From › Routines. */
export const routineInboxRows = defineInboxRows<RoutineNoticeRow>({
  id: "routines",
  from: { id: "routines", label: "Routines", icon: RoutineIcon },
  useRows: useRoutineNoticeRows,
  Row: NoticeRow,
  open: (item: RoutineNoticeRow, _navigate: InboxNavigate, openItem: InboxOpenItem) => openItem({ kind: "routine", routine: { id: item.notice.routine.id, name: item.notice.routine.name } }),
});
