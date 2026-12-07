import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { CancelCircleIcon, CheckmarkCircle02Icon, Clock01Icon, HugeiconsIcon, LockIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { api } from "@/lib/api";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { chatKeys, chatsApi } from "@/features/chats/api";
import { ApprovalInput } from "@/features/chats/approval-input";
import { approvalLabel, canAllow, offersAlwaysAllow } from "@/features/chats/approval-text";
import { timeAgo, timeLeft } from "@/features/chats/format";
import { APPROVAL_SHORTCUTS } from "@/features/chats/keys";
import { parseApproval, type Approval, type ApprovalDecision } from "@/features/chats/run-types";
import { useNow } from "@/features/chats/use-now";
import { agentLogoId, agentName, answerLine, answerTitle, approvalPageState, askerName } from "./approval-state";

/*
 * An approval card's own page, `<WEB_URL>/w/<slug>/approvals/<id>` (contracts/agents-anywhere.md,
 * "Asking", "Screens"): where an agent's terminal sends the person when it can't ask in the
 * terminal (URL elicitation), and where a card that only the card can answer (a write to an app
 * account, money, a cut input) is answered. Signed in, and only for the card's person: anyone else
 * sees that it isn't theirs. Expired and answered cards say so; the agent waits on the card.
 */

const approvalKey = (id: string) => ["approvals", id] as const;

export function ApprovalPage() {
  const { approval: id } = useParams({ strict: false }) as { approval?: string };
  const { me, workspace } = useActiveWorkspace();
  const card = useQuery({
    queryKey: approvalKey(id ?? ""),
    queryFn: async () => parseApproval(await api.request<unknown>("GET", `/v1/approvals/${encodeURIComponent(id ?? "")}`)),
    enabled: Boolean(id),
    retry: (count, error) => !isApiError(error, "not_found") && count < 2,
    // An answer from the Inbox or the terminal shows here too.
    refetchInterval: (query) => (query.state.data?.status === "pending" ? 5_000 : false),
  });

  if (card.isPending) {
    return (
      <Column>
        <Skeleton className="h-[320px] rounded-xl" />
      </Column>
    );
  }
  if (card.isError || !card.data) {
    const missing = isApiError(card.error, "not_found") || !card.data;
    return (
      <Column>
        <Ending
          icon={LockIcon}
          tone="muted"
          title={missing ? "This approval isn't yours" : "This approval didn't load"}
          line={
            missing
              ? `It asks someone else, or it was removed. You're signed in as ${me.user.email}: if it asks another account of yours, sign in as that account and open the link again.`
              : card.error instanceof Error
                ? card.error.message
                : "Try again in a moment."
          }
        >
          {missing ? (
            <Link {...at.inbox()} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
              Open your Inbox
            </Link>
          ) : (
            <Button variant="outline" size="sm" onClick={() => void card.refetch()}>
              Try again
            </Button>
          )}
        </Ending>
      </Column>
    );
  }
  return (
    <Column>
      <Card approval={card.data} workspaceId={workspace.id} />
    </Column>
  );
}

/** The page's column: centered, 600 wide. */
function Column({ children }: { children: ReactNode }) {
  return (
    <ShortcutScope page className="flex flex-1 flex-col items-center overflow-auto px-6 pt-14 pb-16">
      <div className="flex w-full max-w-[600px] min-w-0 flex-col gap-4">{children}</div>
    </ShortcutScope>
  );
}

function Card({ approval, workspaceId }: { approval: Approval; workspaceId: string }) {
  const queryClient = useQueryClient();
  const now = useNow(1_000, approval.status === "pending" && Boolean(approval.expiresAt));
  const state = approvalPageState(approval, now);
  const [denying, setDenying] = useState(false);
  const [reason, setReason] = useState("");
  const asker = askerName(approval);
  const agent = agentName(approval);
  const decide = useMutation({
    mutationFn: ({ decision, message }: { decision: ApprovalDecision; message?: string }) => chatsApi.decideApproval(approval.id, decision, message),
    onSuccess: (answered) => {
      queryClient.setQueryData(approvalKey(approval.id), answered);
      void queryClient.invalidateQueries({ queryKey: chatKeys.allApprovals(workspaceId) });
    },
    onError: (error) => {
      toast.error("Couldn't answer", { description: error.message });
      void queryClient.invalidateQueries({ queryKey: approvalKey(approval.id) });
    },
  });
  const busy = decide.isPending;
  const left = timeLeft(approval.expiresAt, now);
  const minutes = left ? Math.max(1, Math.ceil(left.ms / 60_000)) : null;
  const allowable = canAllow(approval);

  const deny = (event?: FormEvent) => {
    event?.preventDefault();
    decide.mutate({ decision: "deny", message: reason });
  };

  return (
    <>
      <section aria-label="Approval" className="flex flex-col rounded-xl border border-border bg-card text-card-foreground">
        <header className="flex items-start gap-3 border-b border-border px-5 pt-4.5 pb-4">
          <AgentLogo agent={{ id: agentLogoId(approval) ?? "", logo: agentLogoId(approval) }} size={28} className="mt-0.5" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-xs text-muted-foreground">
              {asker} asks · {timeAgo(approval.createdAt)}
            </span>
            <h1 className="text-lg leading-6 font-semibold tracking-[-0.01em]">{approvalLabel(approval)}</h1>
            {approval.details ? <p className="text-sm text-muted-foreground">{approval.details}</p> : null}
          </div>
        </header>
        <div className="flex flex-col gap-3 px-5 py-4">
          <ApprovalInput approval={approval} agentName={agent} mine={state === "pending"} />
          {state === "pending" ? (
            <span className="flex items-center gap-1.25 text-xs text-muted-foreground">
              <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
              {minutes !== null
                ? `${agent} waits ${minutes === 1 ? "1 more minute" : `${minutes} more minutes`}, then carries on without it`
                : `${agent} waits until you answer`}
            </span>
          ) : null}
        </div>
        {state === "pending" ? (
          denying ? (
            <form onSubmit={deny} className="flex items-center gap-2 border-t border-border px-5 py-3.5">
              <Input
                autoFocus
                aria-label={`Why not? Optional, it goes back to ${agent}`}
                placeholder={`Tell ${agent} why (optional)`}
                value={reason}
                maxLength={2000}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
                className="h-7 min-w-0 flex-1"
              />
              <Button type="button" variant="ghost" shortcut="escape" disabled={busy} onClick={() => setDenying(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" loading={busy}>
                Deny
              </Button>
            </form>
          ) : (
            <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
              <Button variant="ghost" shortcut={APPROVAL_SHORTCUTS.deny} disabled={busy} onClick={() => setDenying(true)}>
                Deny
              </Button>
              {offersAlwaysAllow(approval) && !approval.plugin ? (
                <Button
                  variant="outline"
                  shortcut={APPROVAL_SHORTCUTS.always_allow}
                  disabled={!allowable || busy}
                  loading={busy && decide.variables?.decision === "always_allow"}
                  onClick={() => decide.mutate({ decision: "always_allow" })}
                >
                  Always allow
                </Button>
              ) : null}
              <Button
                shortcut={APPROVAL_SHORTCUTS.allow_once}
                showShortcut
                disabled={!allowable || busy}
                loading={busy && decide.variables?.decision === "allow_once"}
                onClick={() => decide.mutate({ decision: "allow_once" })}
              >
                Allow once
              </Button>
            </div>
          )
        ) : null}
      </section>
      {state === "pending" ? null : (
        <Ending
          icon={state === "answered" ? (approval.status === "denied" ? CancelCircleIcon : CheckmarkCircle02Icon) : Clock01Icon}
          tone={state === "answered" ? (approval.status === "denied" ? "muted" : "ok") : "muted"}
          title={state === "expired" ? "This approval expired" : state === "canceled" ? "Nothing to answer now" : answerTitle(approval)}
          line={answerLine(approval, state)}
        >
          {state === "answered" ? <span className="text-xs text-muted-foreground">You can go back to {agent}.</span> : null}
        </Ending>
      )}
    </>
  );
}

/** How a card ended, or why there is none: a mark, a title, a line, and what to do next. */
function Ending({ icon, tone, title, line, children }: { icon: IconSvgElement; tone: "ok" | "muted"; title: string; line: string; children?: ReactNode }) {
  return (
    <section role="status" className="flex flex-col items-center gap-2.5 rounded-xl border border-border bg-card px-6 py-7 text-center">
      <span className={cn("flex size-10 items-center justify-center rounded-full", tone === "ok" ? "bg-success/10 text-success" : "bg-muted text-muted-foreground")}>
        <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-5" />
      </span>
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="max-w-[440px] text-sm text-muted-foreground">{line}</p>
      {children}
    </section>
  );
}
