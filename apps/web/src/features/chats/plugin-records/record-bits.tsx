import type { ReactNode } from "react";
import { ArrowUpRight01Icon, Calendar03Icon, HugeiconsIcon, Mail01Icon, Tick02Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { buttonVariants } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import { textHash, type RecordSavedFile } from "./record-state";
import type { RecordSource, RecordTone } from "./record-parse";

/*
 * The parts both record cards share (Paper "Chat · Record cards library", board 06): the card's
 * frame, the source strip on top, the plugin's tile, and how a value's tone and a time read.
 * Theme tokens only, so light and dark both hold.
 */

/** The card: the workspace record rows' frame (radius 10, a border), clipped for the strip. */
export const CARD_CLASS = "flex min-w-0 flex-col overflow-hidden rounded-[10px] border border-border bg-card text-card-foreground";

/** A value's color. */
export const TONE_CLASS: Record<RecordTone, string> = {
  warning: "text-warning",
  destructive: "text-destructive",
  success: "text-success",
};

/** The tile's fill, one team gradient per plugin name, so a plugin keeps its color. */
const TILE_FILLS = [
  "bg-(image:--team-indigo) text-white",
  "bg-(image:--team-violet) text-white",
  "bg-(image:--team-magenta) text-white",
  "bg-(image:--team-red) text-white",
  "bg-(image:--team-orange) text-white",
  "bg-(image:--team-saffron) text-[#0e0f12]",
] as const;

/** Glyphs for kinds of record people know by sight; any other shows the plugin's initial. */
const KIND_GLYPHS: Record<string, IconSvgElement> = {
  email: Mail01Icon,
  mail: Mail01Icon,
  message: Mail01Icon,
  event: Calendar03Icon,
  meeting: Calendar03Icon,
};

/** The plugin's 16px tile: its color, and the kind's glyph or the plugin's initial. */
export function SourceTile({ plugin, kind }: { plugin: string; kind: string | null }) {
  const fill = TILE_FILLS[Number.parseInt(textHash(plugin.toLowerCase()).slice(-2), 16) % TILE_FILLS.length];
  const glyph = kind ? KIND_GLYPHS[kind] : undefined;
  return (
    <span aria-hidden className={cn("flex size-4 shrink-0 items-center justify-center rounded-[4px]", fill)}>
      {glyph ? <HugeiconsIcon icon={glyph} strokeWidth={2} className="size-2.5" /> : <span className="text-[9px] leading-none font-bold">{plugin.charAt(0).toUpperCase()}</span>}
    </span>
  );
}

/**
 * The strip on top: "From Mail · sam@acme.example", and on the right "Not saved", or a check and
 * "Saved to <path>" that opens the file.
 */
export function SourceStrip({
  source,
  kind,
  place,
  saved,
  onOpenSaved,
}: {
  source: RecordSource;
  kind: string | null;
  /** More places after the account: a set's title. */
  place?: string | null;
  saved: RecordSavedFile | null;
  onOpenSaved?: (file: RecordSavedFile) => void;
}) {
  const where = [source.account, place].filter((part): part is string => Boolean(part));
  return (
    <div className="flex h-[30px] shrink-0 items-center gap-2 border-b border-border bg-muted/60 px-3 text-[12px] leading-4">
      <SourceTile plugin={source.plugin} kind={kind} />
      <span className="shrink-0 text-foreground/80">From {source.plugin}</span>
      {where.map((part, index) => (
        <span key={index} className="flex min-w-0 items-center gap-2 text-muted-foreground">
          <span aria-hidden>·</span>
          <span className="truncate">{part}</span>
        </span>
      ))}
      <span className="min-w-2 flex-1" />
      {saved ? (
        <button
          type="button"
          onClick={() => onOpenSaved?.(saved)}
          disabled={!onOpenSaved}
          title={`Open ${saved.path}`}
          className="flex min-w-0 items-center gap-[5px] rounded-sm text-success outline-none hover:underline focus-visible:underline disabled:no-underline"
        >
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
          <span className="truncate">Saved to {saved.path}</span>
        </button>
      ) : (
        <span className="flex shrink-0 items-center gap-[5px] text-muted-foreground">
          <span aria-hidden className="size-1.5 rounded-full border-[1.2px] border-current" />
          Not saved
        </span>
      )}
    </div>
  );
}

/** "Open in Mail ↗": the record in the plugin itself, in a new tab. */
export function OpenInPlugin({ plugin, url }: { plugin: string; url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "ghost", size: "sm" })}>
      Open in {plugin}
      <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} data-icon="inline-end" className="size-3 text-muted-foreground" />
    </a>
  );
}

/** A row of a card's buttons, 24px, with room between. */
export function ActionRow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex min-w-0 flex-wrap items-center gap-2", className)}>{children}</div>;
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** A record's time on its row: "Today 9:12", "Yesterday", "Dec 14", "Dec 14, 2025"; words the agent wrote as they are. */
export function whenLabel(when: string | null, now: Date = new Date()): string {
  if (!when) return "";
  if (!/^\d{4}-\d{2}-\d{2}T/.test(when)) return when;
  const date = new Date(when);
  if (Number.isNaN(date.getTime())) return "";
  if (sameDay(date, now)) return `Today ${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return "Yesterday";
  const options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
  if (date.getFullYear() !== now.getFullYear()) options.year = "numeric";
  return date.toLocaleDateString("en-US", options);
}

/** "5 open RFIs" from "Open RFIs": the count, and the title with a lowercase first letter unless its word is all capitals. */
export function countLabel(total: number, title: string): string {
  const lower = /^[A-Z][a-z]/.test(title) ? title.charAt(0).toLowerCase() + title.slice(1) : title;
  return `${total} ${lower}`;
}
