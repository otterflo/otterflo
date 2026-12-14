import { useId, type ReactNode } from "react";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { TaskAssigneeMark } from "@otterflo/ui/components/task-card";
import { ArrowRight01Icon, ArrowUpRight01Icon, HugeiconsIcon, LockIcon } from "@otterflo/ui/lib/icons";
import type { TaskAssignee } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { openHere } from "../item-card";
import type { DotTone, Trailing } from "./record-facts";
import { useRecordOpen } from "./record-list";

/*
 * One record in a list card (Paper "Chat · Record cards library", 01 and 04): a 38px row whose
 * lanes are fixed-width slots, so rows line up: the arrow (14), the kind's icon (16), the key and
 * title with a muted suffix, an optional go-to arrow on hover, the right lane (a person, a
 * thumbnail, a progress bar, a status dot) and the one fact that matters, 84 wide at the right.
 *
 * The row is a button that opens the record in place (aria-expanded and aria-controls); its panel
 * (./record-panel.tsx) draws only while open, so what it reads is read only then. The go-to arrow
 * is a real link to the record. Opening never changes a weight: the open record is tinted only.
 */

export interface RecordRowProps {
  /** The row's id in its list, for its open state: its link. */
  id: string;
  /** The record's address, for the go-to arrow: a real link (⌘-click opens a new tab). */
  href: string;
  /** A plain click on the go-to arrow: opens the record here. */
  onGo: () => void;
  /** The kind's 16px mark: TaskStatusIcon for a task. */
  icon: ReactNode;
  /** A task's key (`MKT-1`) or a range's (`GEN-2 – GEN-5`), muted before the title. */
  prefix?: string | null;
  title: string;
  /** Muted after the title: `· Marketing`, `· 3 artboards`, `· Marketing/campaigns`. */
  suffix?: string | null;
  /** The right lane: RecordPerson, RecordThumb, RecordProgress or RecordDot. */
  lane?: ReactNode;
  trailing?: Trailing | null;
  /** The record's facts, as the row's tooltip. */
  tooltip?: string;
  /** What `data-record-kind` says: task, project, design… */
  kind: string;
  /** The open panel (RecordPanel). Drawn only while the row is open. */
  children?: ReactNode;
}

const trailingClass = (trailing: Trailing | null | undefined) =>
  cn("min-w-[84px] shrink-0 truncate text-right text-[13px] leading-[18px] whitespace-nowrap", trailing?.tone === "destructive" ? "text-destructive" : "text-muted-foreground");

/** The key, title and suffix, cut short on one line. */
function TitleLine({ prefix, title, suffix }: Pick<RecordRowProps, "prefix" | "title" | "suffix">) {
  return (
    <span className="min-w-0 flex-1 truncate text-sm leading-5 tracking-[-0.01em]">
      {prefix ? <span className="text-[13px] text-muted-foreground">{prefix} </span> : null}
      <span className="font-medium text-foreground">{title}</span>
      {suffix ? <span className="text-muted-foreground"> · {suffix}</span> : null}
    </span>
  );
}

export function RecordRow({ id, href, onGo, icon, prefix, title, suffix, lane, trailing, tooltip, kind, children }: RecordRowProps) {
  const [open, setOpen] = useRecordOpen(id);
  const panelId = useId();
  const name = prefix ? `${prefix} ${title}` : title;
  return (
    <li data-record-kind={kind} data-open={open ? "" : undefined} className={cn("relative list-none transition-colors", open && "bg-muted/50")}>
      <div className="group/record relative flex h-[38px] items-center gap-2 pr-3 pl-[10px] transition-colors hover:bg-accent/60 has-[[data-record-toggle]:focus-visible]:bg-accent/60">
        <button
          type="button"
          data-record-toggle=""
          aria-expanded={open}
          aria-controls={panelId}
          title={tooltip ?? name}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none after:absolute after:inset-0 after:content-['']"
        >
          <span className="flex w-[14px] shrink-0 justify-center text-muted-foreground">
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className={cn("size-3 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
          </span>
          <span className="flex w-4 shrink-0 items-center justify-center [&_svg]:size-3.5">{icon}</span>
          <TitleLine prefix={prefix} title={title} suffix={suffix} />
        </button>
        <a
          href={href}
          aria-label={`Go to ${name}`}
          title={`Go to ${name}`}
          data-record-go=""
          onClick={(event) => openHere(event, onGo)}
          className="relative z-[1] flex size-6 shrink-0 items-center justify-center rounded-md bg-accent text-foreground opacity-0 outline-none group-hover/record:opacity-100 hover:bg-secondary-hover focus-visible:bg-secondary-hover focus-visible:opacity-100"
        >
          <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        </a>
        {lane ? <span className="flex shrink-0 items-center">{lane}</span> : null}
        <span className={trailingClass(trailing)}>{trailing?.text ?? ""}</span>
      </div>
      {open ? (
        <div id={panelId} data-record-panel="">
          {children}
        </div>
      ) : null}
    </li>
  );
}

// Lanes ----------------------------------------------------------------------------------------

/** A person (an avatar) or an agent (its mark), 20px. */
export function RecordPerson({ person }: { person: TaskAssignee | null | undefined }) {
  return person ? <TaskAssigneeMark assignee={person} className="size-5" /> : null;
}

/** A 30 by 20 picture: a design's cover or an image; `children` is the picture, the plate shows without one. */
export function RecordThumb({ children }: { children?: ReactNode }) {
  return <span className="flex h-5 w-[30px] shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-border bg-muted">{children}</span>;
}

/** A project's progress, 44 by 4. */
export function RecordProgress({ done, total }: { done: number; total: number }) {
  const share = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <span role="presentation" className="block h-1 w-11 overflow-hidden rounded-full bg-border">
      <span className="block h-full rounded-full bg-success" style={{ width: `${Math.round(share * 100)}%` }} />
    </span>
  );
}

const DOT: Record<DotTone, string> = { success: "bg-success", warning: "bg-warning", destructive: "bg-destructive", muted: "bg-muted-foreground/50" };

/** A status dot, 8px. */
export function RecordDot({ tone }: { tone: DotTone }) {
  return <span aria-hidden className={cn("block size-2 rounded-full", DOT[tone])} />;
}

// States ---------------------------------------------------------------------------------------

/** A row while its record loads: the row's size, its lanes as bars. */
export function RecordRowSkeleton() {
  return (
    <li aria-busy="true" aria-label="Loading" data-record-kind="loading" className="flex h-[38px] list-none items-center gap-2 pr-3 pl-[10px]">
      <span className="w-[14px] shrink-0" />
      <Skeleton className="size-3.5 shrink-0 rounded-full" />
      <span className="flex min-w-0 flex-1">
        <Skeleton className="h-2.5 w-64 max-w-full rounded-full" />
      </span>
      <Skeleton className="h-2.5 w-14 shrink-0 rounded-full" />
    </li>
  );
}

/**
 * A record the API says exists but the person may not see: a lock, its key, "Not shared with
 * you" and its team. It doesn't open.
 */
export function RecordRowLocked({ prefix, team }: { prefix?: string | null; team?: string | null }) {
  return (
    <li data-record-kind="locked" className="flex h-[38px] list-none items-center gap-2 pr-3 pl-[10px] text-muted-foreground">
      <span className="w-[14px] shrink-0" />
      <span className="flex w-4 shrink-0 items-center justify-center">
        <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1 truncate text-sm leading-5">
        {prefix ? <span className="text-[13px]">{prefix} </span> : null}Not shared with you
      </span>
      <span className={trailingClass(null)}>{team ?? ""}</span>
    </li>
  );
}

/**
 * A record that isn't one the person can see (gone, or another place's): the link as the agent
 * wrote it and its note, as text in the card. It doesn't open.
 */
export function RecordRowWritten({ head, note }: { head: ReactNode; note?: ReactNode }) {
  return (
    <li data-record-kind="written" className="flex min-h-[38px] list-none items-center py-2 pr-3 pl-[32px] text-sm leading-5">
      <span className="min-w-0">
        {head}
        {note ? <span className="text-muted-foreground"> {note}</span> : null}
      </span>
    </li>
  );
}
