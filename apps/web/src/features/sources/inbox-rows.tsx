import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowRight01Icon, CheckmarkCircle02Icon, HugeiconsIcon, InformationCircleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { clockTime, isToday, timeAgo } from "@/features/chats/format";
import { defineInboxRows, type InboxNavigate, type InboxRowProps, type InboxRowsOptions } from "@/features/inbox/rows";
import { queryErrorText } from "./errors";
import { newColumnsApi, newColumnsKeys, newColumnsQuery, newColumnsRows, newColumnsSummary, newColumnsTables, newColumnsTitle, type NewColumnsRow } from "./new-columns";
import { tableLabel } from "./recommended";
import { DatabaseTile, LEVEL_LABELS, LevelIcon } from "./source-bits";

/*
 * Databases in the Inbox: a `new_columns` item when a database's introspection found columns it
 * didn't have (contracts/data-sources.md, "New columns"), for owners and admins. The row says
 * what they got; Review (O) opens Masking with just those columns, and Done (⌘↵) marks it done
 * for the person.
 */

/** The most columns the open item lists; Review shows every one. */
const SHOWN = 8;

function startOfToday(): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today.toISOString();
}

function useNewColumnsRows(options: InboxRowsOptions) {
  const { workspace } = useActiveWorkspace();
  const manage = workspace.role !== "member";
  const since = options.handled === "today" ? startOfToday() : null;
  const open = useQuery({ ...newColumnsQuery(workspace.id, "open"), enabled: manage, refetchInterval: options.live ? 15_000 : 60_000, retry: false });
  const done = useQuery({ ...newColumnsQuery(workspace.id, "handled", since), enabled: manage && options.handled !== null, retry: false });
  return {
    loaded: !manage || open.isSuccess || open.isError,
    needsYou: newColumnsRows(open.data ?? []).needsYou,
    handled: newColumnsRows(done.data ?? []).handled,
  };
}

/** Masking with only the item's columns. */
const review = (row: NewColumnsRow, navigate: InboxNavigate) =>
  void navigate({ ...at.database(row.notice.database), search: { tab: "masking", notice: row.notice.id } });

function NewColumnsRowView({ item, selected, handled, onSelect, onOpen, onAnswered }: InboxRowProps<NewColumnsRow>) {
  if (selected && !handled) return <NewColumnsCard row={item} onOpen={onOpen} onAnswered={onAnswered} />;
  const { notice } = item;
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
      <span className={cn("flex size-7 shrink-0 items-center justify-center", handled && "opacity-60")}>
        <DatabaseTile size={28} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className={cn("truncate text-sm", handled ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>{newColumnsTitle(notice)}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="shrink-0">Database</span>
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
          <span className="truncate">
            {newColumnsTables(notice)} · {newColumnsSummary(notice)}
          </span>
        </span>
      </div>
      <span className="flex w-28 shrink-0 justify-end">
        {handled ? (
          <span className="flex items-center gap-1.25 text-xs text-foreground">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-muted-foreground" />
            Marked done
          </span>
        ) : (
          <span className={cn("flex h-4.5 items-center rounded-sm px-1.5 text-2xs font-medium", notice.policy === "hidden" ? "bg-warning/10 text-warning" : "bg-tint text-tint-foreground")}>
            {notice.policy === "hidden" ? "To review" : "Check rules"}
          </span>
        )}
      </span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{handled && isToday(item.at) ? clockTime(item.at) : timeAgo(item.at)}</span>
    </div>
  );
}

/** The selected item, open: its columns and what each got, Review and Done. */
function NewColumnsCard({ row, onOpen, onAnswered }: { row: NewColumnsRow; onOpen: () => void; onAnswered: () => void }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  const { notice } = row;
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
  }, []);
  const done = useMutation({
    mutationFn: () => newColumnsApi.markDone(workspace.id, [notice.id]),
    onSuccess: () => onAnswered(),
    onError: (error) => toast.error("Couldn't mark it done", { description: queryErrorText(error) }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: newColumnsKeys.all(workspace.id) }),
  });
  const more = notice.counts.columns - Math.min(notice.columns.length, SHOWN);

  return (
    <ShortcutScope ref={ref} role="listitem" data-inbox-key={row.key} aria-selected className="flex shrink-0 items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <DatabaseTile size={28} />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{newColumnsTitle(notice)}</span>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(notice.createdAt)}</span>
          </div>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="shrink-0">Database</span>
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{newColumnsSummary(notice)}</span>
          </span>
        </div>
        <ul aria-label="New columns" className="flex flex-col rounded-md border border-border bg-background">
          {notice.columns.slice(0, SHOWN).map((column) => (
            <li key={`${column.schema}.${column.table}.${column.column}`} className="flex h-8 min-w-0 items-center gap-2 border-b border-border px-3 last:border-b-0">
              <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-[5px]", column.level === "masked" ? "bg-tint text-tint-foreground" : "bg-muted text-foreground")}>
                <LevelIcon level={column.level} className="size-3" />
              </span>
              <span className="min-w-0 truncate text-sm">
                <span className="text-muted-foreground">{tableLabel(column.schema, column.table)}.</span>
                <span className="font-medium">{column.column}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{column.type}</span>
              <span className="flex-1" />
              <span className="min-w-0 truncate text-xs text-muted-foreground">{column.reason ?? (column.level === "visible" ? "Nothing personal in its name" : "")}</span>
              <span className={cn("w-16 shrink-0 text-right text-xs", column.level === "masked" ? "font-medium text-tint-foreground" : "text-foreground")}>{LEVEL_LABELS[column.level]}</span>
            </li>
          ))}
          {more > 0 ? <li className="flex h-8 items-center px-3 text-xs text-muted-foreground">And {more.toLocaleString("en-US")} more</li> : null}
        </ul>
        <div className="flex items-center gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">
              {notice.policy === "hidden" ? "Nobody sees them until you set them." : "Set by their names. Change any of them in Masking."}
            </span>
          </span>
          <Button variant="ghost" shortcut="o" onClick={onOpen} disabled={done.isPending}>
            Review
          </Button>
          <Button shortcut="mod+enter" loading={done.isPending} onClick={() => done.mutate()}>
            Done
          </Button>
        </div>
      </div>
    </ShortcutScope>
  );
}

/** Databases' row kind in the Inbox (features/inbox/row-registry.ts). */
export const sourceInboxRows = defineInboxRows<NewColumnsRow>({
  id: "databases",
  useRows: useNewColumnsRows,
  Row: NewColumnsRowView,
  open: review,
});
