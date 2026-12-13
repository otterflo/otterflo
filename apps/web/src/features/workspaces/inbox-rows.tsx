import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Alert02Icon, HugeiconsIcon, Tick02Icon, UnavailableIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { queryKeys } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { clockTime, isToday, timeAgo } from "@/features/chats/format";
import { defineInboxRows, type InboxRow, type InboxRowProps, type InboxRowsOptions } from "@/features/inbox/rows";
import { PersonAvatar } from "@/features/settings/settings-page";
import { workspaceKeys, workspacesApi, type InboxJoinRequest } from "./api";

/*
 * Requests to join (W89's Ask to join) in owners' and admins' Inbox: "Sam Taylor asks to join
 * Acme", with Deny (⌘⌫) and Let them in (⌘↵) once selected. Approving makes them a member, in
 * General (contracts/product-api.md, "Asking to join").
 */

export interface JoinRequestRow extends InboxRow {
  entry: InboxJoinRequest;
}

const ADMINS = new Set(["owner", "admin"]);

function startOfToday(): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today.toISOString();
}

/** The workspace's requests as Inbox rows: pending ones need the person, answered ones are handled. */
export function joinRequestRows(entries: readonly InboxJoinRequest[]): { needsYou: JoinRequestRow[]; handled: JoinRequestRow[] } {
  const needsYou: JoinRequestRow[] = [];
  const handled: JoinRequestRow[] = [];
  for (const entry of entries) {
    if (entry.request.status === "pending") needsYou.push({ key: `join:${entry.request.id}`, at: entry.request.createdAt, entry });
    else if (entry.handledAt) handled.push({ key: `join:${entry.request.id}`, at: entry.handledAt, entry });
  }
  return { needsYou, handled };
}

function useJoinRequestRows(options: InboxRowsOptions) {
  const { workspace } = useActiveWorkspace();
  const manage = ADMINS.has(workspace.role);
  const since = options.handled === "today" ? startOfToday() : undefined;
  const open = useQuery({
    queryKey: [...workspaceKeys.joinRequests(workspace.id), "open"],
    queryFn: () => workspacesApi.listJoinRequests(workspace.id, { status: "open" }),
    enabled: manage,
    refetchInterval: options.live ? 15_000 : 60_000,
    retry: false,
  });
  const done = useQuery({
    queryKey: [...workspaceKeys.joinRequests(workspace.id), "handled", since ?? null],
    queryFn: () => workspacesApi.listJoinRequests(workspace.id, { status: "handled", since }),
    enabled: manage && options.handled !== null,
    retry: false,
  });
  return {
    loaded: !manage || open.isSuccess || open.isError,
    needsYou: joinRequestRows(open.data ?? []).needsYou,
    handled: joinRequestRows(done.data ?? []).handled,
  };
}

function JoinRequestInboxRow({ item, selected, handled, onSelect, onOpen, onAnswered }: InboxRowProps<JoinRequestRow>) {
  if (selected && !handled) return <JoinRequestCard row={item} onAnswered={onAnswered} />;
  const { request } = item.entry;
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
      <PersonAvatar name={request.person.name || request.person.email} image={request.person.image} size={24} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className={cn("truncate text-sm", handled ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>
          {request.person.name || request.person.email} asks to join
        </span>
        <PersonLine entry={item.entry} />
      </div>
      <span className="flex w-35 shrink-0 items-center gap-1.25">
        {request.status === "approved" ? (
          <Outcome icon={Tick02Icon} text={answeredBy(item.entry, "Let in")} success />
        ) : request.status === "denied" ? (
          <Outcome icon={UnavailableIcon} text={answeredBy(item.entry, "Denied")} />
        ) : (
          <span className="flex h-4.5 items-center rounded-sm bg-tint px-1.5 text-2xs font-medium text-tint-foreground">Wants in</span>
        )}
      </span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{handled && isToday(item.at) ? clockTime(item.at) : timeAgo(item.at)}</span>
    </div>
  );
}

function answeredBy(entry: InboxJoinRequest, verb: string): string {
  return entry.request.answeredBy ? `${verb} by ${entry.request.answeredBy.name.split(/\s+/)[0]}` : verb;
}

/** Their address, and whether it's proven: approvers see whom they let in. */
function PersonLine({ entry }: { entry: InboxJoinRequest }) {
  const { person } = entry.request;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="truncate">{person.email}</span>
      {person.emailVerified ? null : (
        <span className="flex shrink-0 items-center gap-1 text-warning">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-3" />
          Address not verified
        </span>
      )}
    </span>
  );
}

function Outcome({ icon, text, success }: { icon: typeof Tick02Icon; text: string; success?: boolean }) {
  return (
    <>
      <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden className={cn("size-3.5 shrink-0", success ? "text-success" : "text-muted-foreground")} />
      <span className="truncate text-xs text-foreground">{text}</span>
    </>
  );
}

/** The selected request, open: who asks, and Deny or Let them in. */
function JoinRequestCard({ row, onAnswered }: { row: JoinRequestRow; onAnswered: () => void }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
  }, []);
  const { request } = row.entry;
  const name = request.person.name || request.person.email;
  const answer = useMutation({
    mutationFn: (decision: "approve" | "deny") => workspacesApi.answerJoinRequest(workspace.id, request.id, decision),
    onSuccess: (_, decision) => {
      toast.success(decision === "approve" ? `${name} is in ${workspace.name}` : `Told ${name} no`);
      onAnswered();
    },
    onError: (error) => toast.error("Couldn't answer", { description: error instanceof Error ? error.message : undefined }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.joinRequests(workspace.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.members(workspace.id) });
    },
  });
  const busy = answer.isPending;
  return (
    <ShortcutScope
      ref={ref}
      role="listitem"
      data-inbox-key={row.key}
      aria-selected
      className="flex shrink-0 items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5"
    >
      <PersonAvatar name={name} image={request.person.image} size={24} />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{name} asks to join</span>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(request.createdAt)}</span>
          </div>
          <PersonLine entry={row.entry} />
        </div>
        <div className="flex items-center gap-2">
          <span className="min-w-0 truncate text-xs text-muted-foreground">They join as a member, in General. Add them to team folders in Members.</span>
          <span className="flex-1" />
          <Button variant="ghost" shortcut="mod+backspace" disabled={busy} loading={busy && answer.variables === "deny"} onClick={() => answer.mutate("deny")}>
            Deny
          </Button>
          <Button shortcut="mod+enter" disabled={busy} loading={busy && answer.variables === "approve"} onClick={() => answer.mutate("approve")}>
            Let them in
          </Button>
        </div>
      </div>
    </ShortcutScope>
  );
}

export const joinRequestInboxRows = defineInboxRows<JoinRequestRow>({
  id: "join-requests",
  useRows: useJoinRequestRows,
  Row: JoinRequestInboxRow,
  // ↵ on a handled request: Members, where they are now (or aren't).
  open: (_item, navigate) => void navigate(at.settings("members")),
});
