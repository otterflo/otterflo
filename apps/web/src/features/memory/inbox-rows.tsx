import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { timeAgo } from "@/features/chats/format";
import { defineInboxRows, type InboxNavigate, type InboxRowProps, type InboxRowsOptions } from "@/features/inbox/rows";
import { memoryInboxQuery } from "./api";
import { MemoryIcon } from "./memory-icon";
import { inboxChip, memoryInboxRows, suggestionFrom, suggestionHeading, suggestionPlace, type MemoryInboxRow } from "./rows";
import { SuggestionMeta, useAnswerSuggestion } from "./suggestion-card";

/*
 * Memory in the Inbox (contracts/memory.md, "Suggested by Otterflo"): under Ask first, each
 * memory that waits for someone's Add is a `memory_suggestion` row with "Remember for
 * Fernway?", which opens into the Guide's card: the fact (editable), where it came from, what it
 * replaces, and Add or Not now. It leaves when anyone answers it.
 */

function useMemoryRows(options: InboxRowsOptions) {
  const { workspace } = useActiveWorkspace();
  const open = useQuery({ ...memoryInboxQuery(workspace.id), refetchInterval: options.live ? 15_000 : 60_000, retry: false });
  return { loaded: open.isSuccess || open.isError, needsYou: memoryInboxRows(open.data), handled: [] as MemoryInboxRow[] };
}

/** The Guide, where every memory and its suggestions are. */
const openGuide = (_row: MemoryInboxRow, navigate: InboxNavigate) => void navigate(at.guide());

function Mark() {
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-tint text-primary">
      <MemoryIcon />
    </span>
  );
}

function Crumbs({ row }: { row: MemoryInboxRow }) {
  const from = suggestionFrom(row.item);
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0">{suggestionPlace(row.item)}</span>
      {from ? (
        <>
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
          <span className="truncate">{from}</span>
        </>
      ) : null}
    </span>
  );
}

function MemoryRowView({ item: row, selected, onSelect, onOpen, onAnswered }: InboxRowProps<MemoryInboxRow>) {
  if (selected) return <SuggestionCard row={row} onOpen={onOpen} onAnswered={onAnswered} />;
  return (
    <div
      role="listitem"
      data-inbox-key={row.key}
      aria-selected={selected}
      tabIndex={-1}
      onClick={onSelect}
      onDoubleClick={onOpen}
      className={cn("flex h-13.5 shrink-0 cursor-default items-center gap-3 border-b border-border px-4 outline-none hover:bg-muted/60")}
    >
      <Mark />
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className="truncate text-sm font-semibold text-foreground">{row.item.text}</span>
        <Crumbs row={row} />
      </div>
      <span className="flex shrink-0 justify-end">
        <span className="flex h-4.5 items-center rounded-sm bg-tint px-1.5 text-2xs font-medium text-tint-foreground">{inboxChip(row.item)}</span>
      </span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{timeAgo(row.at)}</span>
    </div>
  );
}

/** The selected row: the Guide's card, with ⌘↵ for Add and ⌘⌫ for Not now. */
function SuggestionCard({ row, onOpen, onAnswered }: { row: MemoryInboxRow; onOpen: () => void; onAnswered: () => void }) {
  const { workspace } = useActiveWorkspace();
  const ref = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(row.item.text);
  const answer = useAnswerSuggestion(workspace.id, row.item, onAnswered);
  const valid = text.trim().length > 0 && text.trim().length <= 280;
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <ShortcutScope ref={ref} role="listitem" data-inbox-key={row.key} aria-selected className="flex shrink-0 items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <Mark />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{suggestionHeading(row.item)}</span>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(row.item.createdAt)}</span>
          </div>
          <Crumbs row={row} />
        </div>
        <Input aria-label="What Otterflo should remember" value={text} maxLength={280} onChange={(event) => setText(event.target.value)} className="h-8 bg-background text-sm" />
        <SuggestionMeta item={row.item} from={null} />
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Edit the words before you add it, if you like. The first answer counts.</span>
          <span className="flex-1" />
          <Button variant="ghost" shortcut="o" disabled={answer.busy} onClick={onOpen}>
            Open the Guide
          </Button>
          <Button variant="ghost" shortcut="mod+backspace" disabled={answer.busy} loading={answer.dismissing} onClick={() => answer.dismiss()}>
            Not now
          </Button>
          <Button shortcut="mod+enter" disabled={answer.busy || !valid} loading={answer.adding} onClick={() => answer.add(text)}>
            Add
          </Button>
        </div>
      </div>
    </ShortcutScope>
  );
}

/** Memory's row kind in the Inbox (features/inbox/row-registry.ts). */
export const memoryInboxRowKind = defineInboxRows<MemoryInboxRow>({
  id: "memory",
  useRows: useMemoryRows,
  Row: MemoryRowView,
  open: openGuide,
});
