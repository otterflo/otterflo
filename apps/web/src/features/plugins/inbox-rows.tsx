import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowRight01Icon, CheckmarkCircle02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { clockTime, isToday, timeAgo } from "@/features/chats/format";
import { defineInboxRows, type InboxNavigate, type InboxRowProps, type InboxRowsOptions } from "@/features/inbox/rows";
import { pluginKeys, pluginRequestsQuery, pluginsApi, useDeclineRequest } from "./api";
import { discoverAt } from "./discover/routes";
import { groupTitle } from "./format";
import { ProviderTile } from "./provider-tile";
import type { PluginRequest } from "./types";

/*
 * A member asking to connect a plugin they can't connect themselves (Ask an admin, Q5;
 * contracts/plugins.md, "Asking an admin"), in the Inbox of owners and admins: who asks for
 * what, for which team folder and why; open, Approve (⌘↵: the app's page, its connect dialog for
 * the request; contracts/lookups.md, "Requests"), Decline and Done. Connecting a plugin of that
 * provider hands it in by itself.
 */

interface RequestRow {
  key: string;
  at: string;
  request: PluginRequest;
}

function startOfToday(): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today.toISOString();
}

/** "Sam Taylor asks to connect Notion", "… for Marketing" when they named a team folder. */
export function requestTitle(request: Pick<PluginRequest, "requestedBy" | "providerName" | "team">): string {
  return `${request.requestedBy.name || "Someone"} asks to connect ${request.providerName}${request.team ? ` for ${request.team.name}` : ""}`;
}

/** Open requests by when they were made; handled ones by when they were done or connected. */
export function requestRows(requests: readonly PluginRequest[]): { needsYou: RequestRow[]; handled: RequestRow[] } {
  const needsYou: RequestRow[] = [];
  const handled: RequestRow[] = [];
  for (const request of requests) {
    const done = request.doneAt ?? request.connectedAt ?? request.declinedAt ?? null;
    (done ? handled : needsYou).push({ key: `plugin-request:${request.id}`, at: done ?? request.createdAt, request });
  }
  return { needsYou, handled };
}

function useRequestRows(options: InboxRowsOptions) {
  const { workspace } = useActiveWorkspace();
  const admin = workspace.role !== "member";
  const since = options.handled === "today" ? startOfToday() : null;
  const open = useQuery({ ...pluginRequestsQuery(workspace.id, "open"), enabled: admin, refetchInterval: options.live ? 15_000 : 60_000, retry: false });
  const done = useQuery({ ...pluginRequestsQuery(workspace.id, "handled", since), enabled: admin && options.handled !== null, retry: false });
  return {
    loaded: !admin || open.isSuccess || open.isError,
    needsYou: requestRows(open.data ?? []).needsYou,
    handled: requestRows(done.data ?? []).handled,
  };
}

/** The app's page in Discover, answering the request: its banner, and the connect dialog with its folder on. */
const openCatalog = (row: RequestRow, navigate: InboxNavigate) =>
  void navigate({ ...discoverAt.app(row.request.provider), search: { request: row.request.id, connect: 1 } });

function Crumbs({ request }: { request: PluginRequest }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0">Plugins</span>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{groupTitle(request.group)}</span>
    </span>
  );
}

function RequestRowView({ item, selected, handled, onSelect, onOpen, onAnswered }: InboxRowProps<RequestRow>) {
  if (selected && !handled) return <RequestCard row={item} onOpen={onOpen} onAnswered={onAnswered} />;
  const { request } = item;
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
      <span className={cn("shrink-0", handled && "opacity-60")}>
        <ProviderTile provider={request.provider} name={request.providerName} group={request.group} size={28} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className={cn("truncate text-sm", handled ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>{requestTitle(request)}</span>
        <Crumbs request={request} />
      </div>
      <span className="flex w-28 shrink-0 justify-end">
        {handled ? (
          <span className="flex items-center gap-1.25 text-xs text-foreground">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-muted-foreground" />
            {request.connectedAt && !request.doneAt ? "Connected" : request.declinedAt && !request.doneAt ? "Declined" : "Marked done"}
          </span>
        ) : (
          <span className="flex h-4.5 items-center rounded-sm bg-tint px-1.5 text-2xs font-medium text-tint-foreground">Request</span>
        )}
      </span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{handled && isToday(item.at) ? clockTime(item.at) : timeAgo(item.at)}</span>
    </div>
  );
}

/** The selected request, open: Connect takes the person to connect it; Done hands it in. */
function RequestCard({ row, onOpen, onAnswered }: { row: RequestRow; onOpen: () => void; onAnswered: () => void }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  const { request } = row;
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
  }, []);
  const done = useMutation({
    mutationFn: () => pluginsApi.markRequestsDone(workspace.id, [request.id]),
    onSuccess: () => onAnswered(),
    onError: (error) => toast.error("Couldn't mark it done", { description: error instanceof Error ? error.message : undefined }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: pluginKeys.requests(workspace.id) }),
  });
  const decline = useDeclineRequest(workspace.id);
  const busy = done.isPending || decline.isPending;
  return (
    <ShortcutScope ref={ref} role="listitem" data-inbox-key={row.key} aria-selected className="flex shrink-0 items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <ProviderTile provider={request.provider} name={request.providerName} group={request.group} size={28} />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{requestTitle(request)}</span>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(request.createdAt)}</span>
          </div>
          <Crumbs request={request} />
        </div>
        <p className="text-xs text-muted-foreground">
          {request.reason
            ? `"${request.reason}"`
            : `${request.requestedBy.name || "They"} can’t connect ${request.providerName} themselves. Connect it for the workspace, and choose who can use it.`}
        </p>
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={() => done.mutate()} loading={done.isPending} disabled={busy}>
            Done
          </Button>
          <Button
            variant="outline"
            loading={decline.isPending}
            disabled={busy}
            onClick={() =>
              decline.mutate(request.id, {
                onSuccess: () => onAnswered(),
                onError: (error) => toast.error("Couldn't decline it", { description: error instanceof Error ? error.message : undefined }),
              })
            }
          >
            Decline
          </Button>
          <Button shortcut="mod+enter" onClick={onOpen} disabled={busy}>
            Approve
          </Button>
        </div>
      </div>
    </ShortcutScope>
  );
}

/** Plugins' row kind in the Inbox (features/inbox/row-registry.ts). */
export const pluginRequestInboxRows = defineInboxRows<RequestRow>({
  id: "plugin-requests",
  useRows: useRequestRows,
  Row: RequestRowView,
  open: openCatalog,
});
