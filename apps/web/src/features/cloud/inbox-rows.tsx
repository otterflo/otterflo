import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowRight01Icon, CheckmarkCircle02Icon, HugeiconsIcon, InformationCircleIcon, Tick02Icon, UnavailableIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { clockTime, isToday, timeAgo } from "@/features/chats/format";
import { defineInboxRows, type InboxNavigate, type InboxRowProps, type InboxRowsOptions } from "@/features/inbox/rows";
import { cloudLinkQuery } from "./api";
import { ServiceTile } from "./cloud-bits";
import { cloudLimitCrumb, cloudLimitEffects, cloudLimitRows, cloudLimitsApi, cloudLimitsKeys, cloudLimitsQuery, cloudLimitTitle, cloudLimitWho, type CloudLimitRow } from "./limit-notices";

/*
 * Otterflo Cloud in the Inbox: a `cloud_limit` item when this server reached a plan limit
 * (contracts/cloud-services.md, "The Inbox at a plan limit"), for owners, admins and server
 * admins. The row says which; open, it says what stopped, what keeps working and who can change
 * the plan: Change the plan (server admins, on app.otterflo.com), Settings (O) and Done (⌘↵).
 */

function startOfToday(): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today.toISOString();
}

function useCloudLimitRows(options: InboxRowsOptions) {
  const { workspace } = useActiveWorkspace();
  const since = options.handled === "today" ? startOfToday() : null;
  const open = useQuery({ ...cloudLimitsQuery(workspace.id, "open"), refetchInterval: options.live ? 15_000 : 60_000, retry: false });
  const done = useQuery({ ...cloudLimitsQuery(workspace.id, "handled", since), enabled: options.handled !== null, retry: false });
  // On hosted Otterflo the plan is the workspace's own: its rows lead to Settings › Billing.
  const hosted = useQuery(cloudLinkQuery()).data?.mode === "hosted";
  const mark = (rows: CloudLimitRow[]) => (hosted ? rows.map((row) => ({ ...row, hosted })) : rows);
  return {
    loaded: open.isSuccess || open.isError,
    needsYou: mark(cloudLimitRows(open.data ?? []).needsYou),
    handled: mark(cloudLimitRows(done.data ?? []).handled),
  };
}

/** Settings › Otterflo Cloud, with the link's banners and usage; on hosted, Settings › Billing. */
const openSettings = (row: CloudLimitRow, navigate: InboxNavigate) => void navigate(at.settings(row.hosted ? "billing" : "otterflo-cloud"));

/** The service's tile with a red badge: used up. */
function LimitMark({ row, dim }: { row: CloudLimitRow; dim?: boolean }) {
  return (
    <span className={cn("relative size-7 shrink-0", dim && "opacity-60")}>
      <ServiceTile service={row.notice.service} size={26} />
      <span aria-hidden className="absolute top-4.5 left-4.5 flex size-3.5 items-center justify-center rounded-[4.5px] border-2 border-muted bg-destructive">
        <span className="h-[1.75px] w-1.5 rounded-[1px] bg-white" />
      </span>
    </span>
  );
}

function Crumbs({ row }: { row: CloudLimitRow }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0">Otterflo Cloud</span>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{cloudLimitCrumb(row.notice)}</span>
    </span>
  );
}

function CloudLimitRowView({ item, selected, handled, onSelect, onOpen, onAnswered }: InboxRowProps<CloudLimitRow>) {
  if (selected && !handled) return <CloudLimitCard row={item} onOpen={onOpen} onAnswered={onAnswered} />;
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
      <LimitMark row={item} dim={handled} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className={cn("truncate text-sm", handled ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>{cloudLimitTitle(item.notice)}</span>
        <Crumbs row={item} />
      </div>
      <span className="flex w-28 shrink-0 justify-end">
        {handled ? (
          <span className="flex items-center gap-1.25 text-xs text-foreground">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-muted-foreground" />
            Marked done
          </span>
        ) : (
          <span className="flex h-4.5 items-center rounded-sm bg-destructive/10 px-1.5 text-2xs font-medium text-destructive">Plan limit</span>
        )}
      </span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{handled && isToday(item.at) ? clockTime(item.at) : timeAgo(item.at)}</span>
    </div>
  );
}

/** The selected item, open: what stopped, what keeps working, who can change the plan. */
function CloudLimitCard({ row, onOpen, onAnswered }: { row: CloudLimitRow; onOpen: () => void; onAnswered: () => void }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  const { notice } = row;
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
  }, []);
  const done = useMutation({
    mutationFn: () => cloudLimitsApi.markDone(workspace.id, [notice.id]),
    onSuccess: () => onAnswered(),
    onError: (error) => toast.error("Couldn't mark it done", { description: error instanceof Error ? error.message : undefined }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: cloudLimitsKeys.all(workspace.id) }),
  });
  const effects = cloudLimitEffects(notice);

  return (
    <ShortcutScope ref={ref} role="listitem" data-inbox-key={row.key} aria-selected className="flex shrink-0 items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <LimitMark row={row} />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{cloudLimitTitle(notice)}</span>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(notice.createdAt)}</span>
          </div>
          <Crumbs row={row} />
        </div>
        <ul aria-label="What it means" className="flex flex-col rounded-md border border-border bg-background">
          <li className="flex h-8 min-w-0 items-center gap-2 border-b border-border px-3">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-destructive/10 text-destructive">
              <HugeiconsIcon icon={UnavailableIcon} strokeWidth={2} aria-hidden className="size-3" />
            </span>
            <span className="min-w-0 truncate text-sm">{effects.stops}</span>
          </li>
          <li className="flex h-8 min-w-0 items-center gap-2 px-3">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-success/10 text-success">
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3" />
            </span>
            <span className="min-w-0 truncate text-sm">{effects.works}</span>
          </li>
        </ul>
        <div className="flex items-center gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{cloudLimitWho(notice, { hosted: row.hosted })}</span>
          </span>
          <Button variant="ghost" shortcut="o" onClick={onOpen} disabled={done.isPending}>
            {row.hosted ? "Billing" : "Settings"}
          </Button>
          {!row.hosted && notice.canManage && notice.manageUrl ? (
            <Button variant="outline" onClick={() => window.open(notice.manageUrl!, "_blank", "noopener")} disabled={done.isPending}>
              Change the plan
            </Button>
          ) : null}
          <Button shortcut="mod+enter" loading={done.isPending} onClick={() => done.mutate()}>
            Done
          </Button>
        </div>
      </div>
    </ShortcutScope>
  );
}

/** Otterflo Cloud's row kind in the Inbox (features/inbox/row-registry.ts). */
export const cloudInboxRows = defineInboxRows<CloudLimitRow>({
  id: "otterflo-cloud",
  useRows: useCloudLimitRows,
  Row: CloudLimitRowView,
  open: openSettings,
});
