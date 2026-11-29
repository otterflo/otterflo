import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowRight01Icon, CheckmarkCircle02Icon, Clock01Icon, HugeiconsIcon, NoteEditIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { clockTime, isToday, timeAgo } from "@/features/chats/format";
import { defineInboxRows, type InboxNavigate, type InboxRowProps, type InboxRowsOptions } from "@/features/inbox/rows";
import { instructionKeys, instructionsApi, instructionsInboxQuery } from "./api";
import { askerLine, diffCounts, diffRows, expiresText, handledLabel, instructionsRows, outcomeLine, requestTitle, within, type InstructionsRow } from "./model";
import type { InstructionsRequest } from "./types";

/*
 * Instructions in the Inbox (contracts/agents-anywhere.md, "Instructions"): an agent's or a
 * person's request to change the workspace's or a team's instructions, for the owners and admins
 * (the diff, who asked through which agent on which device, why; Approve or Decline, with a
 * message if they like; the first answer counts), and its outcome for the asker, until Done.
 */

function startOfToday(): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today.toISOString();
}

function useInstructionsRows(options: InboxRowsOptions) {
  const { workspace } = useActiveWorkspace();
  const since = options.handled === "today" ? startOfToday() : null;
  const open = useQuery({ ...instructionsInboxQuery(workspace.id, "open"), refetchInterval: options.live ? 15_000 : 60_000, retry: false });
  const handled = useQuery({ ...instructionsInboxQuery(workspace.id, "handled", since), enabled: options.handled !== null, retry: false });
  const rows = instructionsRows(open.data ?? [], options.handled === null ? [] : (handled.data ?? []));
  return { loaded: open.isSuccess || open.isError, needsYou: rows.needsYou, handled: rows.handled };
}

/** Settings › Agent instructions, where the layers and their history are. */
const openInstructions = (_row: InstructionsRow, navigate: InboxNavigate) => void navigate(at.settings("agents"));

function Mark({ item, dim }: { item: InstructionsRequest; dim?: boolean }) {
  return (
    <span className={cn("relative flex size-7 shrink-0 items-center justify-center rounded-md bg-tint text-primary", dim && "opacity-60")}>
      <HugeiconsIcon icon={NoteEditIcon} strokeWidth={1.75} aria-hidden className="size-4" />
      {item.asker.agent ? (
        <span className="absolute -right-1 -bottom-1 rounded-[5px] bg-background p-px">
          <AgentLogo agent={{ id: item.asker.agent.id, logo: item.asker.agent.id }} size={14} />
        </span>
      ) : null}
    </span>
  );
}

function Crumbs({ item }: { item: InstructionsRequest }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0">{item.scope === "team" ? (item.team?.name ?? "Team") : "Workspace"}</span>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{item.kind === "instructions_outcome" && item.status !== "pending" ? outcomeLine(item) : askerLine(item)}</span>
    </span>
  );
}

function InstructionsRowView({ item: row, selected, handled, onSelect, onOpen, onAnswered }: InboxRowProps<InstructionsRow>) {
  const { item } = row;
  if (selected && !handled) {
    return item.kind === "instructions_request" ? (
      <RequestCard row={row} onOpen={onOpen} onAnswered={onAnswered} />
    ) : (
      <OutcomeCard row={row} onOpen={onOpen} onAnswered={onAnswered} />
    );
  }
  const counts = diffCounts(item.diff);
  const waitingOnYou = !handled && item.kind === "instructions_request";
  return (
    <div
      role="listitem"
      data-inbox-key={row.key}
      aria-selected={selected}
      tabIndex={-1}
      onClick={onSelect}
      onDoubleClick={onOpen}
      className={cn("flex h-13.5 shrink-0 cursor-default items-center gap-3 border-b border-border px-4 outline-none", selected ? "bg-muted" : "hover:bg-muted/60")}
    >
      <Mark item={item} dim={handled} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className={cn("truncate text-sm", handled ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>{requestTitle(item)}</span>
        <Crumbs item={item} />
      </div>
      <span className="shrink-0 font-mono text-[11px] tabular-nums">
        <span className="text-success">+{counts.added}</span> <span className="text-destructive">−{counts.removed}</span>
      </span>
      <span className="flex w-28 shrink-0 justify-end">
        {handled ? (
          <span className="flex items-center gap-1.25 text-xs text-foreground">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-muted-foreground" />
            {handledLabel(item)}
          </span>
        ) : waitingOnYou ? (
          <span className="flex h-4.5 items-center rounded-sm bg-tint px-1.5 text-2xs font-medium text-tint-foreground">Approve?</span>
        ) : (
          <StatusPill item={item} />
        )}
      </span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{handled && isToday(row.at) ? clockTime(row.at) : timeAgo(row.at)}</span>
    </div>
  );
}

function StatusPill({ item }: { item: InstructionsRequest }) {
  const tone = item.status === "approved" ? "bg-success/10 text-success" : item.status === "denied" ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground";
  const label = item.status === "approved" ? "Approved" : item.status === "denied" ? "Declined" : item.status === "expired" ? "Expired" : "Waiting";
  return <span className={cn("flex h-4.5 items-center rounded-sm px-1.5 text-2xs font-medium", tone)}>{label}</span>;
}

function useFocusOnOpen() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}

function CardShell({ row, children }: { row: InstructionsRow; children: ReactNode }) {
  const ref = useFocusOnOpen();
  const { item } = row;
  return (
    <ShortcutScope ref={ref} role="listitem" data-inbox-key={row.key} aria-selected className="flex shrink-0 items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <Mark item={item} />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{requestTitle(item)}</span>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(item.createdAt)}</span>
          </div>
          <Crumbs item={item} />
        </div>
        {children}
      </div>
    </ShortcutScope>
  );
}

/** Why, in the asker's words. */
function Reason({ item }: { item: InstructionsRequest }) {
  return (
    <p className="text-sm text-foreground">
      <span className="text-muted-foreground">Why: </span>
      {item.reason}
    </p>
  );
}

/** The change, line by line: removed in red, added in green, kept in gray, and what was left out as "…". */
export function DiffView({ diff, className }: { diff: string; className?: string }) {
  const rows = diffRows(diff);
  return (
    <div role="group" aria-label="The change" className={cn("max-h-[260px] overflow-auto rounded-md border border-border bg-background py-1 font-mono text-[12px] leading-[18px]", className)}>
      {rows.map((row, index) =>
        row.kind === "skipped" ? (
          <div key={index} className="px-3 text-muted-foreground">
            …
          </div>
        ) : (
          <div
            key={index}
            className={cn(
              "flex gap-2 px-3 whitespace-pre-wrap",
              row.kind === "added" && "bg-success/8 text-foreground",
              row.kind === "removed" && "bg-destructive/8 text-foreground",
              row.kind === "kept" && "text-muted-foreground",
            )}
          >
            <span aria-hidden className={cn("w-2 shrink-0 select-none", row.kind === "added" ? "text-success" : row.kind === "removed" ? "text-destructive" : "")}>
              {row.kind === "added" ? "+" : row.kind === "removed" ? "−" : " "}
            </span>
            <span className="sr-only">{row.kind === "added" ? "Added: " : row.kind === "removed" ? "Removed: " : ""}</span>
            <span className="min-w-0">{row.text || " "}</span>
          </div>
        ),
      )}
    </div>
  );
}

function Footnote({ icon, children }: { icon: IconSvgElement; children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1.25 text-xs text-muted-foreground">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{children}</span>
    </span>
  );
}

/** An owner's or admin's open request: Decline or Approve, with a message to the asker if they like. */
function RequestCard({ row, onOpen, onAnswered }: { row: InstructionsRow; onOpen: () => void; onAnswered: () => void }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const { item } = row;
  const [message, setMessage] = useState<string | null>(null);
  const first = item.asker.person.name.split(/\s+/)[0];
  const decide = useMutation({
    mutationFn: (approve: boolean) =>
      approve ? instructionsApi.approve(workspace.id, item.id, message?.trim() || undefined) : instructionsApi.deny(workspace.id, item.id, message?.trim() || undefined),
    onSuccess: (answered, approve) => {
      if (approve) toast.success(`Approved ${first}'s change`, { description: answered.version ? `${requestTitle(item).replace(/^Change /, "")} are at version ${answered.version} now.` : undefined });
      else toast(`Declined ${first}'s change`);
      onAnswered();
    },
    onError: (error) => toast.error("Couldn't answer", { description: error.message }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: instructionKeys.all(workspace.id) }),
  });
  const busy = decide.isPending;
  return (
    <CardShell row={row}>
      <Reason item={item} />
      <DiffView diff={item.diff} />
      {message !== null ? (
        <Input
          autoFocus
          value={message}
          maxLength={500}
          aria-label={`A message to ${first}`}
          placeholder={`A message to ${first}, sent with your answer`}
          onChange={(event) => setMessage(event.target.value)}
          className="h-7 bg-background text-sm"
        />
      ) : null}
      <div className="flex items-center gap-2">
        <Footnote icon={Clock01Icon}>{expiresText(item.expiresAt)} · the first answer counts</Footnote>
        <span className="flex-1" />
        {message === null ? (
          <Button variant="ghost" shortcut="m" disabled={busy} onClick={() => setMessage("")}>
            Add a message
          </Button>
        ) : null}
        <Button variant="ghost" shortcut="o" disabled={busy} onClick={onOpen}>
          Open
        </Button>
        <Button variant="ghost" shortcut="mod+backspace" disabled={busy} loading={busy && decide.variables === false} onClick={() => decide.mutate(false)}>
          Decline
        </Button>
        <Button shortcut="mod+enter" disabled={busy} loading={busy && decide.variables === true} onClick={() => decide.mutate(true)}>
          Approve
        </Button>
      </div>
    </CardShell>
  );
}

/** The asker's outcome: approved, declined (with the message), or expired; Done takes it out of Needs you. */
function OutcomeCard({ row, onOpen, onAnswered }: { row: InstructionsRow; onOpen: () => void; onAnswered: () => void }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const { item } = row;
  const done = useMutation({
    mutationFn: () => instructionsApi.markDone(workspace.id, [item.id]),
    onSuccess: () => onAnswered(),
    onError: (error) => toast.error("Couldn't mark it done", { description: error.message }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: instructionKeys.inbox(workspace.id) }),
  });
  const pending = item.status === "pending";
  return (
    <CardShell row={row}>
      <div
        className={cn(
          "flex flex-col gap-1 rounded-md border px-3 py-2 text-sm",
          item.status === "approved" ? "border-success/30 bg-success/5" : item.status === "denied" ? "border-destructive/25 bg-destructive/5" : "border-border bg-background",
        )}
      >
        <span className="font-medium text-foreground">{outcomeLine(item)}</span>
        {item.message ? <span className="text-foreground">“{item.message}”</span> : null}
      </div>
      <Reason item={item} />
      <DiffView diff={item.diff} />
      <div className="flex items-center gap-2">
        <Footnote icon={Clock01Icon}>{pending ? `Waiting for an owner or admin · ${expiresText(item.expiresAt).toLowerCase()}` : `Asked ${within(timeAgo(item.createdAt))}`}</Footnote>
        <span className="flex-1" />
        <Button variant="ghost" shortcut="o" onClick={onOpen} disabled={done.isPending}>
          Open
        </Button>
        {pending ? null : (
          <Button shortcut="mod+enter" loading={done.isPending} onClick={() => done.mutate()}>
            Done
          </Button>
        )}
      </div>
    </CardShell>
  );
}

/** Instructions' row kind in the Inbox (features/inbox/row-registry.ts). */
export const instructionsInboxRows = defineInboxRows<InstructionsRow>({
  id: "instructions",
  useRows: useInstructionsRows,
  Row: InstructionsRowView,
  open: openInstructions,
});
