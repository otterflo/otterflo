import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { OtterAgentIcon } from "@otterflo/ui/components/agent-tile";
import { Input } from "@otterflo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { BubbleChatIcon, CancelCircleIcon, CheckmarkCircle02Icon, Clock01Icon, HugeiconsIcon, Message01Icon, MinusSignCircleIcon, PlusSignIcon, Task01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { errorText, pullCandidatesQuery, pullKeys } from "./api";
import { PersonFace, RailTitle, StateMark, WriteError } from "./bits";
import { usePullScope, useRefresh } from "./context";
import { checksCountText, checkState, checkText, personText, REVIEWER_STATE, taskStatusText } from "./format";
import type { PullCheck, PullConversation, PullPage, PullPerson, Reviewer } from "./types";

/*
 * The right rail (G3, G4): Checks ("2 of 3 passed", each with its state and time, Fix with Otterflo
 * under a failed one), Reviewers (each with where they are, Request review), and the linked task or
 * chat as a card that opens it.
 */

export function PullRail({ onOpenConversation }: { onOpenConversation?: (conversation: PullConversation) => void }) {
  const { page } = usePullScope();
  return (
    <aside aria-label="About this pull request" className="flex w-[280px] shrink-0 flex-col overflow-y-auto border-l border-border pt-1.5">
      <ChecksSection />
      <ReviewersSection />
      {page.conversation ? <LinkedSection conversation={page.conversation} onOpen={onOpenConversation} /> : null}
    </aside>
  );
}

/** A check's mark: passed, failed, running or waiting. */
export function CheckMark({ check, size = 16 }: { check: Pick<PullCheck, "status" | "conclusion">; size?: 14 | 16 }) {
  const state = checkState(check);
  if (state === "passed") return <StateMark state="ok" size={size} />;
  if (state === "failed") return <StateMark state="fail" size={size} />;
  if (state === "running") return <StateMark state="running" size={size} />;
  if (state === "queued") return <StateMark state="pending" size={size} />;
  return <HugeiconsIcon icon={MinusSignCircleIcon} strokeWidth={1.8} aria-hidden className={cn("shrink-0 text-muted-foreground", size === 14 ? "size-3.5" : "size-4")} />;
}

function ChecksSection() {
  const { page } = usePullScope();
  const checks = page.checks;
  return (
    <section aria-label="Checks" className="flex flex-col gap-0.5 border-b border-border px-4 pt-2.5 pb-3.5">
      <RailTitle aside={checksCountText(checks)}>Checks</RailTitle>
      {checks.items.map((check) => (
        <div key={check.id} className="flex flex-col">
          <div className="flex h-7 shrink-0 items-center gap-2">
            <CheckMark check={check} />
            <span className="min-w-0 flex-1 truncate text-xs text-foreground">{check.name}</span>
            <span className={cn("shrink-0 text-[12px] leading-4", checkState(check) === "failed" ? "text-destructive" : "text-muted-foreground")}>{checkText(check)}</span>
          </div>
          {checkState(check) === "failed" ? <FixWithOtterflo check={check.name} className="pl-6" /> : null}
        </div>
      ))}
      {checks.items.length === 0 ? <p className="text-[12px] leading-4 text-muted-foreground">No checks ran on this branch.</p> : null}
    </section>
  );
}

/** Fix with Otterflo under a failed check, when the viewer may ask (a linked conversation, not a fork, open). */
export function FixWithOtterflo({ check, className, variant = "link" }: { check: string; className?: string; variant?: "link" | "button" }) {
  const { api, where, page } = usePullScope();
  const fix = useMutation({
    mutationFn: () => api.fix(where.mountId, where.number, { kind: "check", check }),
    onSuccess: (answer) => toast.success(answer.delivered === "message" ? `Asked Otterflo to fix ${check} in its run.` : `Otterflo started fixing ${check}.`),
    onError: (error) => toast.error(errorText(error)),
  });
  if (!page.viewer.can.fix?.allowed) return null;
  if (variant === "button") {
    return (
      <button
        type="button"
        disabled={fix.isPending}
        onClick={() => fix.mutate()}
        className={cn("inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-80", className)}
      >
        {fix.isPending ? <Spinner variant="current" className="size-3.5" /> : <OtterAgentIcon size={15} />}
        Fix with Otterflo
      </button>
    );
  }
  return (
    <button
      type="button"
      disabled={fix.isPending}
      onClick={() => fix.mutate()}
      className={cn("flex h-[22px] shrink-0 items-center gap-[5px] self-start rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:underline disabled:opacity-70", className)}
    >
      {fix.isPending ? <Spinner variant="current" className="size-3.5" /> : <OtterAgentIcon size={15} />}
      Fix with Otterflo
    </button>
  );
}

const REVIEWER_ICON: Record<Reviewer["state"], { icon: typeof BubbleChatIcon; tone: string }> = {
  waiting: { icon: Clock01Icon, tone: "text-warning" },
  commented: { icon: BubbleChatIcon, tone: "text-muted-foreground" },
  approved: { icon: CheckmarkCircle02Icon, tone: "text-success" },
  changes_requested: { icon: CancelCircleIcon, tone: "text-destructive" },
  dismissed: { icon: MinusSignCircleIcon, tone: "text-muted-foreground" },
};

function ReviewersSection() {
  const { page } = usePullScope();
  return (
    <section aria-label="Reviewers" className="flex flex-col gap-0.5 border-b border-border px-4 pt-2.5 pb-3">
      <RailTitle>Reviewers</RailTitle>
      {page.reviewers.map((reviewer) => {
        const icon = REVIEWER_ICON[reviewer.state];
        return (
          <div key={reviewer.team?.slug ?? reviewer.person.login} className="flex h-[30px] shrink-0 items-center gap-2">
            <PersonFace person={reviewer.person} size={20} />
            <span className="min-w-0 flex-1 truncate text-xs text-foreground">{reviewer.team ? reviewer.team.name : personText(reviewer.person)}</span>
            <HugeiconsIcon icon={icon.icon} strokeWidth={1.7} aria-hidden className={cn("size-3.5 shrink-0", icon.tone)} />
            <span className="min-w-[72px] shrink-0 text-[12px] leading-4 whitespace-nowrap text-muted-foreground">{REVIEWER_STATE[reviewer.state]}</span>
          </div>
        );
      })}
      {page.viewer.can.request_reviewers?.allowed && page.state === "open" ? <RequestReview /> : null}
    </section>
  );
}

/** Request review: a picker of who may be asked (`GET …/reviewers/candidates?q=`), one click asks them. */
export function RequestReview({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const { api, where, page } = usePullScope();
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  const [open, setOpen] = useState(defaultOpen);
  const [q, setQ] = useState("");
  const candidates = useQuery({ ...pullCandidatesQuery(api, where, q.trim()), enabled: open });
  const asked = new Set(page.reviewers.map((reviewer) => reviewer.person.login));
  const request = useMutation({
    mutationFn: ({ login, prefer }: { login: string; prefer?: "app" }) => api.requestReviewers(where.mountId, where.number, { logins: [login], ...(prefer ? { prefer } : {}) }),
    onSuccess: ({ reviewers }) => {
      queryClient.setQueryData<PullPage>(pullKeys.page(where.workspaceId, where.mountId, where.number), (before) => (before ? { ...before, reviewers } : before));
      refresh(["timeline", "merge"]);
      setOpen(false);
      setQ("");
    },
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button type="button" className="flex h-[30px] shrink-0 items-center gap-2 rounded-sm text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground" />
        }
      >
        <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full border border-dashed border-border-focus">
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2.2} className="size-[11px]" />
        </span>
        Request review
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 gap-1">
        <Input autoFocus placeholder="Find people" aria-label="Find people" value={q} onChange={(event) => setQ(event.target.value)} className="h-7" />
        <CandidateList
          loading={candidates.isPending}
          error={candidates.isError ? candidates.error : null}
          people={candidates.data?.people ?? []}
          asked={asked}
          searched={Boolean(q.trim())}
          busy={request.isPending}
          onPick={(login) => request.mutate({ login })}
        />
        <WriteError
          error={request.error}
          action="Ask"
          className="px-1.5"
          onThroughApp={() => request.variables && request.mutate({ login: request.variables.login, prefer: "app" })}
        />
      </PopoverContent>
    </Popover>
  );
}

function LinkedSection({ conversation, onOpen }: { conversation: PullConversation; onOpen?: (conversation: PullConversation) => void }) {
  const task = Boolean(conversation.taskId);
  const status = taskStatusText(conversation.taskStatus);
  return (
    <section aria-label={task ? "Linked task" : "Linked chat"} className="flex flex-col gap-1 px-4 pt-2.5 pb-3.5">
      <RailTitle>{task ? "Linked task" : "Linked chat"}</RailTitle>
      <button
        type="button"
        onClick={() => onOpen?.(conversation)}
        className="flex items-start gap-2 rounded-md border border-border px-2.5 py-2 text-left outline-none hover:bg-accent focus-visible:bg-accent"
      >
        <HugeiconsIcon icon={task ? Task01Icon : Message01Icon} strokeWidth={1.7} aria-hidden className="mt-px size-4 shrink-0 text-primary" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-xs font-medium text-foreground">{task ? conversation.taskId : (conversation.chatTitle ?? "Chat")}</span>
            {task && status ? <span className="shrink-0 text-[12px] leading-4 text-primary">{status}</span> : null}
          </span>
          {task && conversation.taskTitle ? <span className="text-[12px] leading-4 text-muted-foreground">{conversation.taskTitle}</span> : null}
        </span>
      </button>
    </section>
  );
}

/** The picker's people: who may be asked, those already asked grayed out. */
export function CandidateList({
  loading,
  error,
  people,
  asked,
  searched,
  busy,
  onPick,
}: {
  loading: boolean;
  error: unknown;
  people: readonly PullPerson[];
  asked: ReadonlySet<string>;
  searched: boolean;
  busy: boolean;
  onPick: (login: string) => void;
}) {
  return (
    <div className="flex max-h-60 flex-col overflow-y-auto">
      {loading ? (
        <span className="flex h-8 items-center gap-2 px-1.5 text-xs text-muted-foreground">
          <Spinner variant="current" className="size-3.5" />
          Looking…
        </span>
      ) : error ? (
        <p className="px-1.5 py-2 text-xs text-destructive">{errorText(error)}</p>
      ) : people.length === 0 ? (
        <p className="px-1.5 py-2 text-xs text-muted-foreground">{searched ? "Nobody by that name can review here." : "Nobody else can review here."}</p>
      ) : (
        people.map((person) => (
          <button
            key={person.login}
            type="button"
            disabled={asked.has(person.login) || busy}
            onClick={() => onPick(person.login)}
            className="flex h-8 shrink-0 items-center gap-2 rounded-sm px-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-50"
          >
            <PersonFace person={person} size={20} />
            <span className="min-w-0 flex-1 truncate text-foreground">{personText(person)}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{asked.has(person.login) ? "Asked" : person.login}</span>
          </button>
        ))
      )}
    </div>
  );
}
