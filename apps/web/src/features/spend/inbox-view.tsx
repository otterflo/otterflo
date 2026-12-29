import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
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
import { Face } from "@otterflo/ui/components/face";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Kbd } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { firstName } from "@/features/chats/format";
import { FOOTER, ItemBody, ItemFooter, ItemSheet } from "@/features/inbox/item-page";
import { Aside, MainAnswer, OtherAnswer, Quote, useAnswer } from "@/features/inbox/item-parts";
import type { InboxViewProps } from "@/features/inbox/rows";
import { budgetsQuery, spendKeys } from "./api";
import { budgetNoticesApi, budgetNoticesQuery, noticesCoveredBy, type BudgetNotice, type SpendInboxItem } from "./inbox-data";
import { currentMonth, formatCents, monthLabel, parseDollars, resetsOn } from "./money";
import { allowNote, daysLeft, possessive, raiseSteps, runLabel, runLimits, spendRequestKeys, spendRequestsApi, type BudgetRef, type Decision, type SpendRequest } from "./requests";
import { BudgetBar } from "./spend-bits";
import { budgetLevel, fraction } from "./usage";

/*
 * Spend's items as pages in the Inbox: a request to go over a budget with Allow this run (⌘↵), Raise by…
 * (R, then 1 to 3) and Deny (⌘⌫); a budget that reached 80% or 100%, with Done and Raise by…; and what
 * became of the person's own request.
 */
export function SpendView({ item, ...props }: InboxViewProps<SpendInboxItem>) {
  if (item.kind === "spend_request") return <Request {...props} item={item} />;
  return item.kind === "budget_notice" ? <Notice {...props} item={item} /> : <Outcome {...props} item={item} />;
}

type Item<Kind extends SpendInboxItem["kind"]> = InboxViewProps<Extract<SpendInboxItem, { kind: Kind }>>;

function useRefresh(): () => void {
  const { workspace } = useActiveWorkspace();
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: spendRequestKeys.all(workspace.id) });
    void client.invalidateQueries({ queryKey: spendKeys.all(workspace.id) });
  };
}

const whole = (cents: number) => formatCents(cents, { whole: true });

function Request({ item: { request }, line, onAnswered }: Item<"spend_request">) {
  const { workspace } = useActiveWorkspace();
  const refresh = useRefresh();
  const { answer, answering, state } = useAnswer(onAnswered);
  const [custom, setCustom] = useState(false);
  // The budget's own items for the month go with an answer to a request about it.
  const notices = useQuery({ ...budgetNoticesQuery(workspace.id, "open"), retry: false }).data ?? [];
  const { budget } = request;
  const asker = firstName(request.askedBy.name) || "Someone";

  const decide = (decision: Decision) =>
    void answer(
      decision.decision,
      async () => {
        const answered = await spendRequestsApi.decide(workspace.id, request.id, decision);
        const covered = noticesCoveredBy(request, notices);
        if (covered.length) await budgetNoticesApi.markDone(workspace.id, covered).catch(() => undefined);
        if (decision.decision === "deny") toast(`Told ${asker} no`);
        else if (answered?.startError) toast.warning(decision.decision === "raise" ? `Raised ${possessive(budget)} budget` : `Allowed ${asker}'s run`, { description: `The run couldn't start: ${answered.startError}` });
        else if (decision.decision === "raise") toast.success(`Raised ${possessive(budget)} budget by ${whole(decision.amountCents)} for ${monthLabel(budget.month)}`, { description: `${asker}'s run is starting.` });
        else toast.success(`Allowed ${asker}'s run`, { description: `It may go up to ${whole(request.allowCents)} over ${possessive(budget)} budget.` });
      },
      { failed: "Couldn't answer", settled: refresh },
    );
  const raise = (amountCents: number) => decide({ decision: "raise", amountCents });

  return (
    <ItemBody title={line.title} tag={line.tag} detail={`It resets on ${resetsOn(budget.month)}`}>
      <ItemSheet>
        <SpentOf budget={budget} month={budget.month} limitCents={budget.limitCents} spentCents={budget.spentCents} heldCents={budget.heldCents} spenders={request.spenders} />
        <Asks request={request} />
        {custom ? (
          <AnotherAmount budget={budget} busy={answering !== null} onRaise={raise} onBack={() => setCustom(false)} />
        ) : (
          <ItemFooter note={allowNote(request)}>
            <MainAnswer {...state("allow")} onClick={() => decide({ decision: "allow" })}>
              Allow this run
            </MainAnswer>
            <RaiseMenu budget={budget} limitCents={budget.limitCents} note={`${asker}'s run starts as soon as you raise it.`} {...state("raise")} onRaise={raise} onAnother={() => setCustom(true)} />
            <OtherAnswer variant="ghost" shortcut="mod+backspace" {...state("deny")} onClick={() => decide({ decision: "deny" })}>
              Deny
            </OtherAnswer>
          </ItemFooter>
        )}
      </ItemSheet>
    </ItemBody>
  );
}

function Notice({ item: { notice }, line, handled, onAnswered }: Item<"budget_notice">) {
  const { workspace } = useActiveWorkspace();
  const refresh = useRefresh();
  const { answer, answering, state } = useAnswer(onAnswered);
  const [custom, setCustom] = useState(false);
  // As it stands now: it may have been raised since.
  const budgets = useQuery({ ...budgetsQuery(workspace.id), staleTime: 15_000, enabled: !handled }).data;
  const now = budgets?.budgets.find((budget) => budget.id === notice.budget.id) ?? null;
  const month = now?.month ?? notice.month;
  const limitCents = now ? now.limitCents + now.raisedCents : notice.limitCents;

  const done = () => void answer("done", () => budgetNoticesApi.markDone(workspace.id, [notice.id]), { failed: "Couldn't mark it done", settled: refresh });
  const raise = (amountCents: number) =>
    void answer(
      "raise",
      async () => {
        await spendRequestsApi.raise(workspace.id, notice.budget.id, amountCents);
        await budgetNoticesApi.markDone(workspace.id, [notice.id]).catch(() => undefined);
        toast.success(`Raised ${possessive(notice.budget)} budget by ${whole(amountCents)} for ${monthLabel(month)}`);
      },
      { failed: "Couldn't raise it", settled: refresh },
    );

  return (
    <ItemBody title={line.title} tag={line.tag} detail={`It resets on ${resetsOn(month)}`}>
      <ItemSheet>
        <SpentOf budget={notice.budget} month={month} limitCents={limitCents} spentCents={now?.spentCents ?? notice.spentCents} heldCents={now?.heldCents ?? 0} spenders={[]} />
        {custom && !handled ? (
          <AnotherAmount budget={notice.budget} busy={answering !== null} onRaise={raise} onBack={() => setCustom(false)} />
        ) : (
          <ItemFooter note={`A raise is for ${monthLabel(month)} only. Owners and admins are told again at the new limit.`}>
            <MainAnswer {...state("done")} onClick={done}>
              Done
            </MainAnswer>
            <RaiseMenu
              budget={notice.budget}
              limitCents={limitCents}
              note={notice.kind === "budget_spent" ? "Runs it refused can start again once you raise it." : "Runs keep going. This gives them more room."}
              {...state("raise")}
              onRaise={raise}
              onAnother={() => setCustom(true)}
            />
          </ItemFooter>
        )}
      </ItemSheet>
    </ItemBody>
  );
}

/** What became of the person's own request. */
function Outcome({ item: { request }, line, onAnswered }: Item<"spend_outcome">) {
  const { workspace } = useActiveWorkspace();
  const refresh = useRefresh();
  const { answer, state } = useAnswer(onAnswered);
  const { run, budget } = request;
  const allowed = request.status === "allowed" || request.status === "raised";
  const says =
    request.status === "expired"
      ? "Nobody answered within 7 days."
      : request.startError
        ? `It couldn't start: ${request.startError}`
        : request.startedRunId
          ? "It started."
          : null;
  const done = () => void answer("done", () => spendRequestsApi.markDone(workspace.id, { requestIds: [request.id] }), { failed: "Couldn't mark it done", settled: refresh });
  return (
    <ItemBody title={line.title} detail={runLabel(run)}>
      <ItemSheet>
        {says ? <p className="text-base leading-[26px] wrap-anywhere text-foreground">{says}</p> : null}
        {run.content && !request.startedRunId ? (
          <div className="flex flex-col gap-1.5">
            <Aside>Your message wasn't sent:</Aside>
            <Quote>{run.content}</Quote>
          </div>
        ) : null}
        {allowed ? null : <Aside>{`${possessive(budget).replace(/^./, (letter) => letter.toUpperCase())} budget resets on ${resetsOn(request.month)}.`}</Aside>}
        <ItemFooter>
          <MainAnswer {...state("done")} onClick={done}>
            Done
          </MainAnswer>
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}

/** What a budget spent of its limit, its bar, who spent it, and what that means for new runs. */
function SpentOf({
  budget,
  month,
  limitCents,
  spentCents,
  heldCents,
  spenders,
}: {
  budget: Pick<BudgetRef, "scope" | "name">;
  month: string;
  limitCents: number;
  spentCents: number;
  heldCents: number;
  spenders: SpendRequest["spenders"];
}) {
  const level = budgetLevel(spentCents, limitCents, heldCents);
  const refused = budget.scope === "team" ? `New ${budget.name} runs are refused` : budget.scope === "person" ? `New runs for ${firstName(budget.name)} are refused` : "New runs are refused";
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-foreground">
        <span className="text-[26px] leading-8 font-semibold tracking-[-0.02em] tabular-nums">{formatCents(spentCents)}</span>
        <span className="text-sm text-muted-foreground">
          of {whole(limitCents)} · {daysLeft(month)}
        </span>
      </p>
      <BudgetBar thick fraction={fraction(spentCents, limitCents)} level={level} label={`${budget.name}: ${formatCents(spentCents)} of ${formatCents(limitCents)}`} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {spenders.map((spender) => (
          <span key={spender.userId} className="flex min-w-0 items-center gap-1.5">
            <Face aria-hidden name={spender.name} size={20} />
            <span className="min-w-0 wrap-anywhere text-foreground">
              {spender.name} <span className="text-muted-foreground tabular-nums">{formatCents(spender.spentCents)}</span>
            </span>
          </span>
        ))}
        <span className="text-muted-foreground">{level === "spent" ? refused : `${formatCents(Math.max(0, limitCents - spentCents - heldCents))} left`}</span>
      </div>
    </div>
  );
}

/** Who asks for which run: "Casey Reed asks to run “MKT-15 Finish the pricing FAQ”", and with what it may spend. */
function Asks({ request: { askedBy, run } }: { request: SpendRequest }) {
  const folder = run.folder?.replace(/^\//, "").replace(/\//g, " / ");
  return (
    <div className="flex min-w-0 items-start gap-2.5 border-t border-line-subtle pt-3.5">
      <Face aria-hidden name={askedBy.name} size={24} />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm wrap-anywhere text-foreground">
          {askedBy.name} asks to {run.stoppedRunId ? "carry on with" : "run"} {run.title ? <span dir="auto">“{runLabel(run)}”</span> : "an agent in a chat"}
        </p>
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <AgentLogo agent={{ id: run.agent.id }} size={14} />
          <span>{[run.agent.name, folder, runLimits(run)].filter(Boolean).join(" · ")}</span>
        </p>
      </div>
    </div>
  );
}

const nameOf = (budget: Pick<BudgetRef, "name" | "scope">): string => (budget.scope === "workspace" ? "the workspace" : budget.name);

/** Raise by… (R): three amounts (1 to 3), or another one, for this month only. */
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
  note: ReactNode;
  disabled: boolean;
  loading: boolean;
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
    const step = steps[Number(event.key) - 1];
    if (step === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    pick(step);
  };
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <OtherAnswer shortcut="r" disabled={disabled} loading={loading}>
            Raise by…
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden data-icon="inline-end" />
          </OtherAnswer>
        }
      />
      <DropdownMenuContent align="end" className="w-62" onKeyDown={onKeyDown}>
        {/* A group label needs its group (Base UI). */}
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            Raise {nameOf(budget)} for {monthLabel(currentMonth())}
          </DropdownMenuLabel>
          {steps.map((step, index) => (
            <DropdownMenuItem key={step} onClick={() => pick(step)}>
              <span className="flex-1">+ {whole(step)}</span>
              <span className="text-xs text-muted-foreground">to {whole(limitCents + step)}</span>
              <Kbd aria-hidden size="sm">
                {index + 1}
              </Kbd>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuItem onClick={onAnother}>Another amount…</DropdownMenuItem>
        <DropdownMenuSeparator />
        <p className="px-2 pt-0.5 pb-1.5 text-xs text-muted-foreground">{note}</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Another amount: dollars typed in, raised on Enter. Esc goes back. */
function AnotherAmount({ budget, busy, onRaise, onBack }: { budget: Pick<BudgetRef, "name" | "scope">; busy: boolean; onRaise: (amountCents: number) => void; onBack: () => void }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const cents = parseDollars(text);
    if (cents === null || cents < 100) return setProblem("Type an amount of at least $1, such as 150.");
    if (cents > 100_000_000) return setProblem("That's more than a budget can be.");
    onRaise(cents);
  };
  return (
    <form data-slot="item-footer" onSubmit={submit} className={cn(FOOTER, "flex min-w-0 flex-wrap items-center gap-2")}>
      <span className="text-sm text-foreground">Raise {nameOf(budget)} by</span>
      <InputGroup className="h-9 w-32 rounded-[9px]">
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
        />
      </InputGroup>
      <span role="status" className={cn("min-w-0 flex-[1_1_140px] text-xs", problem ? "text-destructive" : "text-muted-foreground")}>
        {problem ?? "For this month only."}
      </span>
      <Button type="button" size="page" variant="ghost" shortcut="escape" disabled={busy} onClick={onBack}>
        Cancel
      </Button>
      <KeyTooltip keys="enter">
        <Button type="submit" size="page" loading={busy}>
          Raise
        </Button>
      </KeyTooltip>
    </form>
  );
}
