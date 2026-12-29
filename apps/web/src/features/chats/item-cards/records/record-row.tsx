import { Fragment, useId, type ReactNode } from "react";
import { Face } from "@otterflo/ui/components/face";
import { OpenChevron } from "@otterflo/ui/components/open-row";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { ArrowUpRight01Icon, HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import type { TaskAssignee } from "@otterflo/ui/lib/tasks";
import { thingName } from "@otterflo/ui/lib/thing-name";
import { cn } from "@otterflo/ui/lib/utils";
import { openHere } from "../item-card";
import type { Trailing } from "./record-facts";
import { useRecordOpen } from "./record-list";

/*
 * One record in a list card: its mark, its name, and in quiet words what else matters, the one fact
 * that counts last. Beside a page, where the chat is narrow, the facts stand under the name; in a
 * wide chat they stand at the right on the same line. Then a person, a small picture or a progress
 * bar, and the sign that the row opens.
 *
 * A click opens the record in place (aria-expanded and aria-controls); its panel (./record-panel.tsx)
 * draws only while open, so what it reads is read only then. The arrow goes to the record itself and
 * is a real link. It takes the person's or the picture's place under the pointer and on keyboard
 * focus, so nothing moves; on a touch screen, where nothing hovers, the two stand side by side.
 */

export interface RecordRowProps {
  /** The row's id in its list, for its open state: its link. */
  id: string;
  /** The record's address, for the arrow: a real link (⌘-click opens a new tab). */
  href: string;
  /** A plain click on the arrow: opens the record here. */
  onGo: () => void;
  /** The kind's mark, at most 16 wide: TaskStatusIcon for a task. */
  icon: ReactNode;
  title: string;
  /** A task's key (`MKT-1`) or a range's (`GEN-2 – GEN-5`): the first of the facts, never cut. */
  prefix?: string | null;
  /** Where it is or what it is: `Marketing`, `3 artboards`, `Marketing/campaigns`. Cut when there is no room. */
  suffix?: string | null;
  /** The fact that counts, never cut. Red when something went wrong. */
  trailing?: Trailing | null;
  /** RecordPerson, RecordThumb or RecordProgress. */
  lane?: ReactNode;
  /** The record's facts, as the row's tooltip. */
  tooltip?: string;
  /** What `data-record-kind` says: task, project, design… */
  kind: string;
  /** The open panel (RecordPanel). Drawn only while the row is open. */
  children?: ReactNode;
}

/** Every row's own box: 46 high with its words on one line, 54 with two. */
export const RECORD_ROW = "flex min-h-[46px] min-w-0 items-center gap-2.5 px-3 py-2";

/** The name and its facts: two lines, or one where the list is wide. */
export const RECORD_WORDS = "flex min-w-0 flex-1 flex-col @lg/records:flex-row @lg/records:items-baseline @lg/records:gap-4";
const FACTS = "min-w-0 text-[12px] leading-4 text-muted-foreground tabular-nums @lg/records:max-w-[60%] @lg/records:shrink-0";

export interface RecordFact {
  text: string;
  /** It gives way where there is no room. The others are never cut. */
  cut?: boolean;
  tone?: "wrong" | "strong";
}

/** The quiet line of a row. `whole`: it takes as many lines as it needs, and nothing gives way. */
export function RecordFacts({ facts, whole = false }: { facts: readonly RecordFact[]; whole?: boolean }) {
  if (!facts.length) return null;
  return (
    <span className={cn(FACTS, whole ? "wrap-anywhere @lg/records:text-right" : "flex items-baseline")}>
      {facts.map((fact, index) => (
        <Fragment key={index}>
          {index > 0 ? <span className={cn(!whole && "shrink-0 whitespace-pre")}> · </span> : null}
          <span className={cn(!whole && (fact.cut ? "truncate" : "shrink-0"), fact.cut && "min-w-0", fact.tone === "wrong" && "text-destructive", fact.tone === "strong" && "text-foreground")}>{fact.text}</span>
        </Fragment>
      ))}
    </span>
  );
}

export function RecordRow({ id, href, onGo, icon, prefix, title, suffix, lane, trailing, tooltip, kind, children }: RecordRowProps) {
  const [open, setOpen] = useRecordOpen(id);
  const panelId = useId();
  const name = prefix ? `${prefix} ${title}` : title;
  const facts: RecordFact[] = [
    ...(prefix ? [{ text: prefix }] : []),
    ...(suffix ? [{ text: suffix, cut: true }] : []),
    ...(trailing ? [{ text: trailing.text, tone: trailing.tone === "destructive" ? ("wrong" as const) : undefined }] : []),
  ];
  return (
    <li data-record-kind={kind} data-open={open ? "" : undefined} className="relative list-none">
      <div
        className={cn(
          RECORD_ROW,
          // `--row` is the color it has now, for what is cut out of it (two faces, one over the other).
          "group/record relative bg-(--row) [--row:var(--background)] hover:[--row:var(--accent)] has-[:focus-visible]:[--row:var(--accent)]",
        )}
      >
        <button
          type="button"
          data-record-toggle=""
          aria-expanded={open}
          aria-controls={panelId}
          title={tooltip ?? name}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none after:absolute after:inset-0"
        >
          <span className="flex w-4 shrink-0 items-center justify-center">{icon}</span>
          <span className={RECORD_WORDS}>
            <span dir="auto" className="min-w-0 flex-auto truncate text-left text-sm font-medium text-foreground">
              {thingName(title)}
            </span>
            <RecordFacts facts={facts} />
          </span>
        </button>
        {/* Where the facts stand at the right, a row with nobody on it keeps the edge the others have. */}
        <span
          data-record-lane=""
          className="flex shrink-0 items-center empty:hidden empty:w-5 group-hover/record:opacity-0 group-has-[[data-record-go]:focus-visible]/record:opacity-0 @lg/records:group-has-[[data-record-lane]:not(:empty)]/records:empty:block pointer-coarse:opacity-100!"
        >
          {lane}
        </span>
        <span className="pointer-events-none absolute inset-y-0 right-[30px] flex items-center bg-[linear-gradient(to_right,transparent,var(--row)_12px)] pl-4 opacity-0 group-hover/record:opacity-100 group-has-[[data-record-go]:focus-visible]/record:opacity-100 forced-colors:bg-[Canvas] pointer-coarse:static pointer-coarse:-mx-1.5 pointer-coarse:bg-none pointer-coarse:pl-0 pointer-coarse:opacity-100">
          <a
            href={href}
            aria-label={`Go to ${name}`}
            title={`Go to ${name}`}
            data-record-go=""
            onClick={(event) => openHere(event, onGo)}
            className="pointer-events-auto relative z-1 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:bg-foreground/8 focus-visible:text-foreground pointer-coarse:size-8"
          >
            <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.75} aria-hidden className="size-4" />
          </a>
        </span>
        <OpenChevron open={open} />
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

/** A person's or an agent's face, 20 wide. */
export function RecordPerson({ person, className }: { person: TaskAssignee | null | undefined; className?: string }) {
  if (!person) return null;
  return person.type === "agent" ? <Face agent={{ harness: person.id, name: person.name }} size={20} className={className} /> : <Face name={person.name} size={20} className={className} />;
}

/** A 30 by 20 picture: a design's cover or an image; `children` is the picture, the plate shows without one. */
export function RecordThumb({ children }: { children?: ReactNode }) {
  return <span className="flex h-5 w-[30px] shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-line-subtle bg-canvas">{children}</span>;
}

/** A project's progress, 30 by 4. The words beside it say the numbers. */
export function RecordProgress({ done, total }: { done: number; total: number }) {
  const share = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <span role="presentation" className="block h-1 w-[30px] overflow-hidden rounded-full bg-meter-track forced-color-adjust-none">
      <span className="block h-full rounded-full bg-status-done" style={{ width: `${Math.round(share * 100)}%` }} />
    </span>
  );
}

// States ---------------------------------------------------------------------------------------

/** A row while its record loads: the row's size, its words as bars. */
export function RecordRowSkeleton() {
  return (
    <li aria-busy="true" aria-label="Loading" data-record-kind="loading" className={cn(RECORD_ROW, "list-none")}>
      <Skeleton className="size-4 shrink-0 rounded-full" />
      <span className={cn(RECORD_WORDS, "@lg/records:justify-between")}>
        <span className="flex h-5 items-center">
          <Skeleton className="h-2.5 w-44 max-w-full rounded-full" />
        </span>
        <span className="flex h-4 items-center">
          <Skeleton className="h-2 w-24 max-w-full rounded-full" />
        </span>
      </span>
    </li>
  );
}

/**
 * A record the API says exists but the person may not see: a lock, "Not shared with you", its key and
 * its team. It doesn't open.
 */
export function RecordRowLocked({ prefix, team }: { prefix?: string | null; team?: string | null }) {
  return (
    <li data-record-kind="locked" className={cn(RECORD_ROW, "list-none")}>
      <span className="flex w-4 shrink-0 items-center justify-center text-muted-foreground">
        <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-4" />
      </span>
      <span className={RECORD_WORDS}>
        <span className="min-w-0 flex-auto truncate text-sm text-muted-foreground">Not shared with you</span>
        <RecordFacts facts={[...(prefix ? [{ text: prefix }] : []), ...(team ? [{ text: team, cut: true }] : [])]} />
      </span>
    </li>
  );
}

/**
 * A record that isn't one the person can see (gone, or another place's): the link as the agent
 * wrote it and its note, as text in the card. It doesn't open.
 */
export function RecordRowWritten({ head, note }: { head: ReactNode; note?: ReactNode }) {
  return (
    <li data-record-kind="written" className={cn(RECORD_ROW, "list-none pl-[38px] text-sm")}>
      <span className="min-w-0 wrap-anywhere">
        {head}
        {note ? <span className="text-muted-foreground"> {note}</span> : null}
      </span>
    </li>
  );
}
