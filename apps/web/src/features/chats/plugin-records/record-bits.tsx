import { useEffect, useRef, type ReactNode } from "react";
import { ArrowUpRight01Icon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { buttonVariants } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { cn } from "@otterflo/ui/lib/utils";
import { pageTime } from "@/lib/time";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { RECORD_ROW, RECORD_WORDS } from "../item-cards/records/record-row";
import type { RecordSavedFile } from "./record-state";
import type { RecordTone } from "./record-parse";

/*
 * What a plugin's record and its table share: the card, the mark of what it is, how a value that
 * stands out looks, its buttons, and the line that says where it was saved.
 */

/** The card of the workspace's own records (../item-cards/records/record-list.tsx). What is in it knows how wide it is. */
export const CARD_CLASS = "@container/records flex w-full min-w-0 flex-col overflow-hidden rounded-lg border border-line-raised text-foreground";

/** A value that stands out. A warning has no color of its own: amber says that something waits for the reader. */
export const TONE_CLASS: Record<RecordTone, string> = {
  warning: "font-medium",
  destructive: "text-destructive",
  success: "text-success",
};

/** Icons for kinds of record people know by sight; any other shows the plugins' own. */
const KIND_DRAWINGS: ReadonlyMap<string | null, ColorIconName> = new Map([
  ["email", "mail"],
  ["mail", "mail"],
  ["message", "mail"],
  ["event", "calendar"],
  ["meeting", "calendar"],
]);

export function KindIcon({ kind }: { kind: string | null }) {
  return <IconSlot icon={<ColorIcon name={KIND_DRAWINGS.get(kind) ?? ROLE_DRAWINGS.plugins} />} />;
}

/** While an answer still writes a record: its row, with bars for the words. */
export function RecordComing() {
  return (
    <div aria-busy="true" aria-label="Loading a record" role="status" className={CARD_CLASS} data-plugin-record="coming">
      <div className={RECORD_ROW}>
        <Skeleton className="size-4 shrink-0" />
        <span className={cn(RECORD_WORDS, "@lg/records:justify-between")}>
          <span className="flex h-5 items-center">
            <Skeleton className="h-2.5 w-44 max-w-full" />
          </span>
          <span className="flex h-4 items-center">
            <Skeleton className="h-2 w-24 max-w-full" />
          </span>
        </span>
      </div>
    </div>
  );
}

/** "Open in Mail ↗": the record in the plugin itself, in a new tab. */
export function OpenInPlugin({ plugin, url, main = false }: { plugin: string; url: string; /** It is the only thing to do here. */ main?: boolean }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: main ? "outline" : "ghost", size: "sm" }), "min-w-0 max-w-full shrink no-underline")}>
      <span className="truncate">Open in {plugin}</span>
      <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} data-icon="inline-end" aria-hidden className="size-3 text-muted-foreground" />
    </a>
  );
}

/** The buttons, and at the right what else there is to say, or under them where there is no room. */
export function ActionRow({ children, note, className }: { children: ReactNode; note?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2", className)}>
      <span className="flex max-w-full min-w-0 flex-wrap items-center gap-1.5 empty:hidden">{children}</span>
      {note ? <span className="min-w-0 text-[12px] leading-4 wrap-anywhere text-muted-foreground">{note}</span> : null}
    </div>
  );
}

/**
 * Where it was saved, at the card's end and there while the card is closed. It opens the file. The button
 * that saved it is gone then, so the keyboard goes on from here, unless it is somewhere else by now.
 */
export function SavedTo({ file, justNow = false, onOpen }: { file: RecordSavedFile; justNow?: boolean; onOpen?: (file: RecordSavedFile) => void }) {
  const self = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (justNow && (document.activeElement === null || document.activeElement === document.body)) self.current?.focus({ preventScroll: true });
  }, [justNow]);
  const words = (
    <>
      <IconSlot icon={Tick02Icon} className="text-success" />
      <span className="min-w-0 wrap-anywhere">Saved to {file.path}</span>
    </>
  );
  const line = "flex min-h-9 w-full min-w-0 items-center gap-2.5 border-t border-line-subtle px-3 py-2 text-left text-[12px] leading-4 text-muted-foreground pointer-coarse:min-h-11";
  if (!onOpen) return <p className={line}>{words}</p>;
  return (
    <button ref={self} type="button" title={`Open ${file.path}`} onClick={() => onOpen(file)} className={cn(line, "outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground")}>
      {words}
    </button>
  );
}

/** When it was, by the clock: "9:12 AM", "Fri 4:40 PM", "Dec 14"; words the agent wrote as they are. */
export function whenWords(when: string | null, now: Date = new Date()): string {
  if (!when) return "";
  return /^\d{4}-\d{2}-\d{2}(T|$)/.test(when) ? pageTime(when, now) : when;
}
