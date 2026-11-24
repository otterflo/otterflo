import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Kbd, ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  HugeiconsIcon,
  InformationCircleIcon,
  Tick02Icon,
  UnavailableIcon,
  Wallet01Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { teamsQuery } from "@/lib/api/queries";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { teamIconFor } from "@/lib/teams/team-icons";
import { clockTime, isToday, timeAgo } from "@/features/chats/format";
import { PersonAvatar } from "@/features/settings/settings-page";
import { budgetsQuery, spendKeys } from "./api";
import { budgetNoticesApi, budgetNoticesQuery, noticesCoveredBy, spendInboxItems, type BudgetNotice, type SpendInboxItem } from "./inbox-data";
import { formatCents, monthLabel, parseDollars, resetsOn } from "./money";
import {
  allowNote,
  daysLeft,
  outcomeTitle,
  possessive,
  raiseSteps,
  requestTitle,
  runLabel,
  runLimits,
  spendInboxQuery,
  spendRequestKeys,
  spendRequestsApi,
  type BudgetRef,
  type Decision,
  type SpendRequest,
} from "./requests";
import { BudgetBar } from "./spend-bits";
import { budgetLevel, fraction } from "./usage";

/*
 * Spend's rows in the Inbox (W44 · over budget · inbox item): a request to go over a budget with
 * Deny (⌘⌫), Raise by… (R, then 1–3) and Allow this run (⌘↵); a budget that reached 80% or 100%
 * with Raise by… and Done; and the asker's outcome, until they mark it done. The Inbox page puts
 * these at the top of Needs you, and under Handled.
 */

/** "Today" as the API's `since`: local midnight. */
function startOfToday(): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today.toISOString();
}

/** Spend's Inbox items: what needs the person, and what they handled (today, or ever with `all`). */
export function useSpendInbox(options: { handled?: "today" | "all" | null; live?: boolean } = {}) {
  const { workspace } = useActiveWorkspace();
  const handled = options.handled ?? null;
  const since = handled === "today" ? startOfToday() : null;
  const every = options.live ? 15_000 : 60_000;
  const openRequests = useQuery({ ...spendInboxQuery(workspace.id, "open"), refetchInterval: every, retry: false });
  const openNotices = useQuery({ ...budgetNoticesQuery(workspace.id, "open"), refetchInterval: every, retry: false });
  const doneRequests = useQuery({ ...spendInboxQuery(workspace.id, "handled", since), enabled: handled !== null, retry: false });
  const doneNotices = useQuery({ ...budgetNoticesQuery(workspace.id, "handled", since), enabled: handled !== null, retry: false });
  const open = spendInboxItems({ requests: openRequests.data ?? [], notices: openNotices.data ?? [] });
  const done = spendInboxItems({ requests: doneRequests.data ?? [], notices: doneNotices.data ?? [] });
  return {
    loaded: openRequests.isSuccess || openNotices.isSuccess,
    needsYou: open.needsYou,
    handled: done.handled,
    openNotices: openNotices.data ?? [],
  };
}

/** How many of spend's items need the person: for the Inbox's badge and its Needs you count. */
export function useSpendInboxCount(): number {
  return useSpendInbox().needsYou.length;
}

/** Spend's rows in one of the Inbox's lists. The first one that waits for an answer opens. */
export function SpendInboxRows({ items, openNotices = [], handled = false }: { items: readonly SpendInboxItem[]; openNotices?: readonly BudgetNotice[]; handled?: boolean }) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const actionable = (item: SpendInboxItem) => !handled && (item.kind === "spend_request" || item.kind === "budget_notice");
  const selected = items.find((item) => item.key === selectedKey) ?? (handled ? null : items.find(actionable)) ?? null;
  return (
    <>
      {items.map((item) =>
        selected?.key === item.key && actionable(item) ? (
          item.kind === "spend_request" ? (
            <RequestCard key={item.key} request={item.request} openNotices={openNotices} />
          ) : item.kind === "budget_notice" ? (
            <NoticeCard key={item.key} notice={item.notice} />
          ) : null
        ) : (
          <SpendRow key={item.key} item={item} handled={handled} selected={selected?.key === item.key} onSelect={() => setSelectedKey(item.key)} />
        ),
      )}
    </>
  );
}

// Marks -------------------------------------------------------------------------------------

/** A budget's 28 mark: its team's square, its person, or the workspace's, with a red badge once spent. */
function BudgetMark({ budget, spent, dim }: { budget: Pick<BudgetRef, "scope" | "name" | "teamId">; spent: boolean; dim?: boolean }) {
  const { workspace } = useActiveWorkspace();
  const teams = useQuery({ ...teamsQuery(workspace.id), staleTime: 60_000, enabled: budget.scope === "team" });
  const team = budget.scope === "team" ? (teams.data?.find((entry) => entry.id === budget.teamId) ?? null) : null;
  return (
    <span className={cn("relative size-7 shrink-0", dim && "opacity-60")}>
      {budget.scope === "person" ? (
        <PersonAvatar name={budget.name} size={28} />
      ) : budget.scope === "team" ? (
        <TeamSquare color={team?.color} icon={teamIconFor(team)} size={28} label={budget.name} />
      ) : (
        <TeamSquare color="indigo" icon={Wallet01Icon} size={28} label={budget.name} />
      )}
      {spent ? (
        <span aria-hidden className="absolute top-4.5 left-4.5 flex size-3.5 items-center justify-center rounded-[4.5px] border-2 border-muted bg-destructive">
          <span className="h-[1.75px] w-1.5 rounded-[1px] bg-white" />
        </span>
      ) : null}
    </span>
  );
}

function Crumbs({ budget, month, tail }: { budget: Pick<BudgetRef, "name">; month: string; tail?: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0">Budget</span>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
      <span className="truncate font-medium text-foreground">{budget.name}</span>
      <span className="shrink-0">· resets {resetsOn(month)}</span>
      {tail ? <span className="truncate">· {tail}</span> : null}
    </span>
  );
}

// Collapsed rows ----------------------------------------------------------------------------

function noticeTitle(notice: BudgetNotice): string {
  const name = notice.budget.scope === "workspace" ? "The workspace" : notice.budget.name;
  return notice.kind === "budget_spent"
    ? `${name} reached ${notice.budget.scope === "person" ? "their" : "its"} ${monthLabel(notice.month)} budget`
    : `${name} is at 80% of ${notice.budget.scope === "person" ? "their" : "its"} ${monthLabel(notice.month)} budget`;
}

function SpendRow({ item, handled, selected, onSelect }: { item: SpendInboxItem; handled: boolean; selected: boolean; onSelect: () => void }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const done = useMutation({
    mutationFn: (requestId: string) => spendRequestsApi.markDone(workspace.id, { requestIds: [requestId] }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: spendRequestKeys.all(workspace.id) }),
  });

  let title: string;
  let line: ReactNode;
  let mark: ReactNode;
  let outcome: ReactNode = null;
  let actions: ReactNode = null;
  if (item.kind === "budget_notice") {
    title = noticeTitle(item.notice);
    line = <Crumbs budget={item.notice.budget} month={item.notice.month} />;
    mark = <BudgetMark budget={item.notice.budget} spent={item.notice.kind === "budget_spent"} dim={handled} />;
    outcome = handled ? <Outcome icon={CheckmarkCircle02Icon} text="Marked done" /> : <Chip tone="destructive">{item.notice.kind === "budget_spent" ? "Spent" : "80%"}</Chip>;
  } else {
    const { request } = item;
    mark = <BudgetMark budget={request.budget} spent={item.kind === "spend_request" && request.status === "pending"} dim={handled} />;
    if (item.kind === "spend_request") {
      title = requestTitle(request);
      line = <Crumbs budget={request.budget} month={request.month} tail={`${request.askedBy.name} ${request.run.stoppedRunId ? "asks to carry on" : "asks to go over"}`} />;
      outcome = handled ? (
        request.status === "denied" ? (
          <Outcome icon={UnavailableIcon} text="Denied" muted />
        ) : (
          <Outcome icon={Tick02Icon} text={request.status === "raised" ? `Raised ${formatCents(request.raisedCents ?? 0, { whole: true })}` : "Allowed"} success />
        )
      ) : (
        <Chip tone="destructive">Over budget</Chip>
      );
    } else {
      title = outcomeTitle(request);
      line = (
        <span className="truncate text-xs text-muted-foreground">
          {runLabel(request.run)}
          {request.startError ? ` · it couldn't start: ${request.startError}` : request.startedRunId ? " · it started" : ""}
        </span>
      );
      const where = request.run.taskId
        ? () => void navigate({ to: "/tasks/$taskId", params: { taskId: request.run.taskId! } })
        : request.run.chatId
          ? () => void navigate({ to: "/chats/$chatId", params: { chatId: request.run.chatId! } })
          : null;
      outcome = handled ? (
        <Outcome icon={CheckmarkCircle02Icon} text="Marked done" />
      ) : (
        <Outcome
          icon={request.status === "allowed" || request.status === "raised" ? Tick02Icon : UnavailableIcon}
          text={request.status === "allowed" ? "Allowed" : request.status === "raised" ? "Raised" : request.status === "denied" ? "Denied" : "Expired"}
          success={request.status === "allowed" || request.status === "raised"}
          muted={request.status === "denied" || request.status === "expired"}
        />
      );
      actions = handled ? null : (
        <span className="flex shrink-0 items-center gap-1">
          {where ? (
            <Button size="sm" variant="ghost" onClick={where}>
              Open
            </Button>
          ) : null}
          <Button size="sm" variant="outline" loading={done.isPending} onClick={() => done.mutate(request.id)}>
            Done
          </Button>
        </span>
      );
    }
  }
  return (
    <div
      role="listitem"
      data-inbox-key={item.key}
      aria-selected={selected}
      tabIndex={-1}
      onClick={onSelect}
      className={cn("flex h-13.5 shrink-0 cursor-default items-center gap-3 border-b border-border px-4 outline-none", selected ? "bg-muted" : "hover:bg-muted/60")}
    >
      {mark}
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className={cn("truncate text-sm", handled ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>{title}</span>
        {line}
      </div>
      {actions}
      <span className="flex w-35 shrink-0 items-center gap-1.25">{outcome}</span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{handled && isToday(item.at) ? clockTime(item.at) : timeAgo(item.at)}</span>
    </div>
  );
}

function Chip({ tone, children }: { tone: "destructive" | "agent"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "flex h-4.5 items-center rounded-sm px-1.5 text-2xs font-medium",
        tone === "destructive" ? "bg-destructive/10 text-destructive" : "bg-agent-tint text-agent-foreground",
      )}
    >
      {children}
    </span>
  );
}

function Outcome({ icon, text, success, muted }: { icon: typeof Tick02Icon; text: string; success?: boolean; muted?: boolean }) {
  return (
    <>
      <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden className={cn("size-3.5 shrink-0", success ? "text-success" : muted ? "text-muted-foreground" : "text-muted-foreground")} />
      <span className="truncate text-xs text-foreground">{text}</span>
    </>
  );
}

// Open cards --------------------------------------------------------------------------------

/** The budget's plate: what it spent of its limit, its bar, who spent it, and what that means. */
function BudgetPlate({
  budget,
  month,
  limitCents,
  spentCents,
  heldCents,
  spenders,
  children,
}: {
  budget: Pick<BudgetRef, "scope" | "name">;
  month: string;
  limitCents: number;
  spentCents: number;
  heldCents: number;
  spenders: SpendRequest["spenders"];
  children?: ReactNode;
}) {
  const level = budgetLevel(spentCents, limitCents, heldCents);
  const refused = level === "spent";
  return (
    <div className="flex flex-col rounded-md border border-border bg-background">
      <div className="flex items-center gap-4 p-3">
        <div className="flex w-37.5 shrink-0 flex-col gap-0.5">
          <span className="text-lg leading-5.5 font-semibold tracking-[-0.01em] text-foreground tabular-nums">{formatCents(spentCents)}</span>
          <span className="text-xs text-muted-foreground">
            of {formatCents(limitCents, { whole: true })} · {daysLeft(month)}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <BudgetBar fraction={fraction(spentCents, limitCents)} level={level} label={`${budget.name}: ${formatCents(spentCents)} of ${formatCents(limitCents)}`} />
          <div className="flex min-w-0 items-center gap-3.5">
            {spenders.map((spender) => (
              <span key={spender.userId} className="flex min-w-0 items-center gap-1.5">
                <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-[7px] leading-2 font-semibold text-foreground">
                  {initials(spender.name)}
                </span>
                <span className="truncate text-xs text-foreground">
                  {spender.name} <span className="text-muted-foreground tabular-nums">{formatCents(spender.spentCents)}</span>
                </span>
              </span>
            ))}
            <span className="flex-1" />
            <span className="flex shrink-0 items-center gap-1.25 text-xs text-foreground">
              {refused ? (
                <>
                  <span aria-hidden className="flex size-3.25 items-center justify-center rounded-[4px] bg-destructive">
                    <span className="h-[1.75px] w-1.5 rounded-[1px] bg-white" />
                  </span>
                  {budget.scope === "team" ? `New ${budget.name} runs are refused` : budget.scope === "person" ? `New runs for ${budget.name.split(/\s+/)[0]} are refused` : "New runs are refused"}
                </>
              ) : (
                `${formatCents(Math.max(0, limitCents - spentCents - heldCents))} left`
              )}
            </span>
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}

/** What the asker's run will do: "Marcus Lee wants to run [Codex] “Finish the pricing FAQ” in Marketing / Spring launch". */
function AskLine({ request }: { request: SpendRequest }) {
  const title = request.run.title;
  const folder = request.run.folder?.replace(/^\//, "").replace(/\//g, " / ");
  return (
    <div className="flex min-w-0 items-center gap-2.5 border-t border-border px-3 py-2.5">
      <PersonAvatar name={request.askedBy.name} size={20} />
      <span className="shrink-0 text-sm text-foreground">
        <span className="font-medium">{request.askedBy.name}</span>{" "}
        <span className="text-muted-foreground">{request.run.stoppedRunId ? "wants to carry on with" : "wants to run"}</span>
      </span>
      <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-sm border border-border pr-2 pl-1">
        <AgentLogo agent={{ id: request.run.agent.id }} size={16} builtInMark="wand" />
        <span className="text-xs font-medium text-foreground">{request.run.agent.name}</span>
      </span>
      {title ? <span className="min-w-0 truncate text-sm text-foreground">“{request.run.taskId ? `${request.run.taskId} ${title}` : title}”</span> : <span className="text-sm text-muted-foreground">in a chat</span>}
      {folder ? <span className="min-w-0 shrink truncate text-xs text-muted-foreground">in {folder}</span> : null}
      <span className="flex-1" />
      <span className="shrink-0 text-xs text-muted-foreground">{runLimits(request.run)}</span>
    </div>
  );
}

/** An open card: focused when it opens, so its keys work at once. */
function useFocusOnOpen() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}

function CardShell({
  mark,
  title,
  at,
  crumbs,
  children,
  shellRef,
}: {
  mark: ReactNode;
  title: string;
  at: string;
  crumbs: ReactNode;
  children: ReactNode;
  shellRef: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <ShortcutScope
      ref={shellRef}
      role="listitem"
      aria-selected
      className="flex shrink-0 items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5"
    >
      {mark}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{title}</span>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(at)}</span>
          </div>
          {crumbs}
        </div>
        {children}
      </div>
    </ShortcutScope>
  );
}

function useSpendRefresh() {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: spendRequestKeys.all(workspace.id) });
    void queryClient.invalidateQueries({ queryKey: spendKeys.all(workspace.id) });
  };
}

/** An approver's open request (W44 · inbox item). */
function RequestCard({ request, openNotices }: { request: SpendRequest; openNotices: readonly BudgetNotice[] }) {
  const { workspace } = useActiveWorkspace();
  const refresh = useSpendRefresh();
  const ref = useFocusOnOpen();
  const [custom, setCustom] = useState(false);
  const decide = useMutation({
    mutationFn: (decision: Decision) => spendRequestsApi.decide(workspace.id, request.id, decision),
    onSuccess: async (answered, decision) => {
      // Answering covers the budget's own item for the month.
      const covered = noticesCoveredBy(request, openNotices);
      if (covered.length) await budgetNoticesApi.markDone(workspace.id, covered).catch(() => undefined);
      const first = request.askedBy.name.split(/\s+/)[0];
      if (decision.decision === "deny") toast(`Told ${first} no`);
      else if (answered?.startError) toast.warning(`Raised ${possessive(request.budget)} budget`, { description: `The run couldn't start: ${answered.startError}` });
      else if (decision.decision === "raise") toast.success(`Raised ${possessive(request.budget)} budget by ${formatCents(decision.amountCents, { whole: true })} for ${monthLabel(request.budget.month)}`, { description: `${first}'s run is starting.` });
      else toast.success(`Allowed ${first}'s run`, { description: `It may go up to ${formatCents(request.allowCents, { whole: true })} over ${possessive(request.budget)} budget.` });
    },
    onError: (error) => toast.error("Couldn't answer", { description: error instanceof Error ? error.message : undefined }),
    onSettled: refresh,
  });
  const busy = decide.isPending;
  const raise = (amountCents: number) => decide.mutate({ decision: "raise", amountCents });

  return (
    <CardShell
      shellRef={ref}
      mark={<BudgetMark budget={request.budget} spent />}
      title={requestTitle(request)}
      at={request.createdAt}
      crumbs={<Crumbs budget={request.budget} month={request.budget.month} />}
    >
      <BudgetPlate
        budget={request.budget}
        month={request.budget.month}
        limitCents={request.budget.limitCents}
        spentCents={request.budget.spentCents}
        heldCents={request.budget.heldCents}
        spenders={request.spenders}
      >
        <AskLine request={request} />
      </BudgetPlate>
      {custom ? (
        <AnotherAmount budget={request.budget} busy={busy} onRaise={raise} onCancel={() => setCustom(false)} />
      ) : (
        <div className="flex items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.25 text-xs text-muted-foreground">
            <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{allowNote(request)}</span>
          </span>
          <span className="flex-1" />
          <Button variant="ghost" shortcut="mod+backspace" disabled={busy} loading={busy && decide.variables?.decision === "deny"} onClick={() => decide.mutate({ decision: "deny" })}>
            Deny
          </Button>
          <RaiseMenu
            budget={request.budget}
            limitCents={request.budget.limitCents}
            note={`${request.askedBy.name.split(/\s+/)[0]}'s run starts as soon as you raise it.`}
            disabled={busy}
            loading={busy && decide.variables?.decision === "raise"}
            onRaise={raise}
            onAnother={() => setCustom(true)}
          />
          <Button shortcut="mod+enter" disabled={busy} loading={busy && decide.variables?.decision === "allow"} onClick={() => decide.mutate({ decision: "allow" })}>
            Allow this run
          </Button>
        </div>
      )}
    </CardShell>
  );
}

/** A budget's 80% or 100% item for owners and admins, with Raise by… and Done. */
function NoticeCard({ notice }: { notice: BudgetNotice }) {
  const { workspace } = useActiveWorkspace();
  const refresh = useSpendRefresh();
  const ref = useFocusOnOpen();
  const [custom, setCustom] = useState(false);
  const budgets = useQuery({ ...budgetsQuery(workspace.id), staleTime: 15_000 });
  const now = budgets.data?.budgets.find((budget) => budget.id === notice.budget.id) ?? null;
  const limitCents = now ? now.limitCents + now.raisedCents : notice.limitCents;
  const markDone = useMutation({
    mutationFn: () => budgetNoticesApi.markDone(workspace.id, [notice.id]),
    onSettled: refresh,
  });
  const raise = useMutation({
    mutationFn: async (amountCents: number) => {
      await spendRequestsApi.raise(workspace.id, notice.budget.id, amountCents);
      await budgetNoticesApi.markDone(workspace.id, [notice.id]).catch(() => undefined);
      return amountCents;
    },
    onSuccess: (amountCents) => toast.success(`Raised ${possessive(notice.budget)} budget by ${formatCents(amountCents, { whole: true })} for ${monthLabel(now?.month ?? notice.month)}`),
    onError: (error) => toast.error("Couldn't raise it", { description: error instanceof Error ? error.message : undefined }),
    onSettled: refresh,
  });
  const busy = raise.isPending || markDone.isPending;
  return (
    <CardShell
      shellRef={ref}
      mark={<BudgetMark budget={notice.budget} spent={notice.kind === "budget_spent"} />}
      title={noticeTitle(notice)}
      at={notice.createdAt}
      crumbs={<Crumbs budget={notice.budget} month={notice.month} />}
    >
      <BudgetPlate
        budget={notice.budget}
        month={now?.month ?? notice.month}
        limitCents={limitCents}
        spentCents={now?.spentCents ?? notice.spentCents}
        heldCents={now?.heldCents ?? 0}
        spenders={[]}
      />
      {custom ? (
        <AnotherAmount budget={notice.budget} busy={busy} onRaise={(amount) => raise.mutate(amount)} onCancel={() => setCustom(false)} />
      ) : (
        <div className="flex items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.25 text-xs text-muted-foreground">
            <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">A raise is for {monthLabel(now?.month ?? notice.month)} only. Owners and admins are told again at the new limit.</span>
          </span>
          <span className="flex-1" />
          <Button variant="ghost" shortcut="mod+backspace" disabled={busy} loading={markDone.isPending} onClick={() => markDone.mutate()}>
            Done
          </Button>
          <RaiseMenu
            budget={notice.budget}
            limitCents={limitCents}
            note={notice.kind === "budget_spent" ? "Runs it refused can start again once you raise it." : "Runs keep going; this gives them more room."}
            disabled={busy}
            loading={raise.isPending}
            onRaise={(amount) => raise.mutate(amount)}
            onAnother={() => setCustom(true)}
          />
        </div>
      )}
    </CardShell>
  );
}

// Raise by… ---------------------------------------------------------------------------------

/** Raise by… (R): three amounts (1–3), or another amount, for this month only. */
function RaiseMenu({
  budget,
  limitCents,
  note,
  disabled,
  loading,
  onRaise,
  onAnother,
}: {
  budget: Pick<BudgetRef, "name" | "scope">;
  limitCents: number;
  note: string;
  disabled?: boolean;
  loading?: boolean;
  onRaise: (amountCents: number) => void;
  onAnother: () => void;
}) {
  const [open, setOpen] = useState(false);
  const steps = raiseSteps(limitCents);
  const pick = (amountCents: number) => {
    setOpen(false);
    onRaise(amountCents);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = Number(event.key) - 1;
    if (!event.metaKey && !event.ctrlKey && !event.altKey && steps[index] !== undefined) {
      event.preventDefault();
      pick(steps[index]!);
    }
  };
  const name = budget.scope === "workspace" ? "the workspace" : budget.name;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <Button variant="outline" shortcut="r" disabled={disabled} loading={loading}>
            Raise by…
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className={cn("size-3.5 transition-transform", open && "rotate-180")} />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-62" onKeyDown={onKeyDown}>
        {/* A group label needs its group (Base UI). */}
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            Raise {name} for {monthLabel(currentMonthKey())}
          </DropdownMenuLabel>
          {steps.map((step, index) => (
            <DropdownMenuItem key={step} onClick={() => pick(step)}>
              <span className="flex-1">+ {formatCents(step, { whole: true })}</span>
              <span className="text-xs text-muted-foreground">to {formatCents(limitCents + step, { whole: true })}</span>
              <Kbd aria-hidden size="sm">
                {index + 1}
              </Kbd>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuItem
          onClick={() => {
            setOpen(false);
            onAnother();
          }}
        >
          Another amount…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <p className="px-2 pt-0.5 pb-1.5 text-xs text-muted-foreground">{note}</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function currentMonthKey(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Another amount: dollars typed in, raised on Enter; Esc goes back. */
function AnotherAmount({ budget, busy, onRaise, onCancel }: { budget: Pick<BudgetRef, "name" | "scope">; busy: boolean; onRaise: (amountCents: number) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const cents = parseDollars(text);
    if (cents === null || cents < 100) {
      setProblem("Type an amount of at least $1, such as 150.");
      return;
    }
    if (cents > 100_000_000) {
      setProblem("That's more than a budget can be.");
      return;
    }
    onRaise(cents);
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-2">
      <span className="shrink-0 text-sm text-foreground">Raise {budget.scope === "workspace" ? "the workspace" : budget.name} by</span>
      <InputGroup className="h-7 w-32 bg-background">
        <InputGroupAddon>$</InputGroupAddon>
        <InputGroupInput
          autoFocus
          inputMode="decimal"
          aria-label="Amount in dollars"
          aria-invalid={problem ? true : undefined}
          value={text}
          disabled={busy}
          onChange={(event) => {
            setText(event.target.value);
            setProblem(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onCancel();
            }
          }}
        />
      </InputGroup>
      <span className={cn("min-w-0 flex-1 truncate text-xs", problem ? "text-destructive" : "text-muted-foreground")}>{problem ?? "For this month only."}</span>
      <Button type="button" variant="ghost" shortcut="escape" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" loading={busy}>
        Raise
        <Kbd aria-hidden variant="quiet" size="sm">
          ↵
        </Kbd>
      </Button>
    </form>
  );
}
