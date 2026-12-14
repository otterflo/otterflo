import type { ReactNode } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import { openHere } from "../item-card";
import type { ProjectSplit } from "./record-facts";

/*
 * What an open record shows (Paper "Chat · Record cards library", 02 and 03), indented to its
 * title: the agent's note about it, then a glance at the record itself, then one main button, a
 * quiet link and a muted fact at the right. The pieces below are the glances the kinds share.
 *
 * Actions only go somewhere in this version: changing a record from its row (Approve, Retry)
 * comes later, with its own confirmation.
 */

/** Somewhere an action goes: a real link, opened here on a plain click. */
export interface RecordAction {
  label: string;
  href: string;
  onOpen: () => void;
}

export interface RecordPanelProps {
  /** The agent's note: the rest of its list item, drawn with the answer's own Markdown parts. */
  note?: ReactNode;
  /** The glance at the record: a picture, first lines, its tasks… */
  children?: ReactNode;
  primary?: RecordAction | null;
  /** The quiet link beside it, only when it goes somewhere else. */
  secondary?: RecordAction | null;
  /** A muted fact at the right: `Alex Morgan leads · Due Apr 2`. */
  meta?: string | null;
}

export function RecordPanel({ note, children, primary, secondary, meta }: RecordPanelProps) {
  // 5px on top + the 9px under the row's 20px title line = 14px, the same as the bottom.
  return (
    <div className="flex flex-col gap-3 pt-[5px] pr-[14px] pb-[14px] pl-[56px]">
      {note ? (
        <div data-record-note="" className="text-sm leading-[22px] text-foreground/80 [&_p]:text-sm [&_p]:leading-[22px] [&>div]:flex [&>div]:flex-col [&>div]:gap-2">
          {note}
        </div>
      ) : null}
      {children}
      {primary || secondary || meta ? <RecordActions primary={primary} secondary={secondary} meta={meta} /> : null}
    </div>
  );
}

const actionLink = (action: RecordAction, main: boolean) => (
  <a
    href={action.href}
    onClick={(event) => openHere(event, action.onOpen)}
    data-record-action={main ? "primary" : "secondary"}
    className={cn(buttonVariants({ variant: main ? "default" : "ghost", size: "sm" }), "h-6 px-2.5 text-[13px] leading-[18px] no-underline")}
  >
    {action.label}
  </a>
);

/** One primary 24px button, a ghost link, and the muted meta at the right. */
export function RecordActions({ primary, secondary, meta }: Pick<RecordPanelProps, "primary" | "secondary" | "meta">) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      {primary ? actionLink(primary, true) : null}
      {secondary ? actionLink(secondary, false) : null}
      <span className="flex-1" />
      {meta ? <span className="min-w-0 truncate text-[13px] leading-[18px] text-muted-foreground">{meta}</span> : null}
    </div>
  );
}

// Glances --------------------------------------------------------------------------------------

/** An inset box: a doc's first lines, a chat's last message, a folder's first children. */
export function RecordInset({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-col overflow-hidden rounded-lg border border-border bg-background [&>*+*]:border-t [&>*+*]:border-border", className)}>{children}</div>;
}

/** A row inside an inset: a mark, a name and a muted fact, 32 high, a hairline between rows. */
export function RecordInsetRow({ mark, name, fact, href, onOpen }: { mark?: ReactNode; name: string; fact?: string | null; href?: string; onOpen?: () => void }) {
  const body = (
    <>
      {mark ? <span className="flex w-[18px] shrink-0 items-center justify-center [&_svg]:size-3.5">{mark}</span> : null}
      <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px] text-foreground">{name}</span>
      {fact ? <span className="shrink-0 text-[13px] leading-[18px] text-muted-foreground">{fact}</span> : null}
    </>
  );
  const row = "flex h-8 shrink-0 items-center gap-2 px-2.5";
  if (!href || !onOpen) return <div className={row}>{body}</div>;
  return (
    <a href={href} onClick={(event) => openHere(event, onOpen)} className={cn(row, "no-underline outline-none hover:bg-accent/60 focus-visible:bg-accent/60")}>
      {body}
    </a>
  );
}

/** Something that went wrong: the failure in plain words, and its detail in monospace. */
export function RecordErrorBox({ title, detail }: { title: string; detail?: string | null }) {
  return (
    <div role="note" className="flex flex-col gap-1 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5">
      <span className="text-[13px] leading-[18px] font-medium text-destructive">{title}</span>
      {detail ? <span className="font-mono text-xs leading-[18px] break-words text-muted-foreground">{detail}</span> : null}
    </div>
  );
}

const SPLIT: Array<{ key: keyof ProjectSplit; label: string; color: string }> = [
  { key: "done", label: "done", color: "bg-success" },
  { key: "review", label: "in review", color: "bg-link" },
  { key: "progress", label: "in progress", color: "bg-link/45" },
  { key: "todo", label: "to do", color: "bg-border" },
];

/** A project's tasks as one bar, split by where they stand, with the counts under it. */
export function RecordStatusBar({ split }: { split: ProjectSplit }) {
  const parts = SPLIT.filter((part) => split[part.key] > 0);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-[3px]" role="presentation">
        {parts.length ? parts.map((part) => <span key={part.key} className={cn("block h-full", part.color)} style={{ flexGrow: split[part.key], flexBasis: 0 }} />) : <span className="block h-full flex-1 bg-border" />}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-[18px] text-muted-foreground">
        {parts.map((part) => (
          <span key={part.key}>
            {split[part.key]} {part.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Pictures in a row, 120 by 76 each, their names under them. */
export function RecordThumbs({ items }: { items: Array<{ key: string; picture: ReactNode; name: string; href?: string; onOpen?: () => void }> }) {
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item) => {
        const body = (
          <>
            <span className="flex h-[76px] w-full items-center justify-center overflow-hidden rounded-md border border-border bg-muted">{item.picture}</span>
            <span className="truncate text-xs leading-4 text-muted-foreground">{item.name}</span>
          </>
        );
        return item.href && item.onOpen ? (
          <a key={item.key} href={item.href} onClick={(event) => openHere(event, item.onOpen!)} className="flex w-[120px] shrink-0 flex-col gap-1.5 no-underline outline-none hover:opacity-90 focus-visible:opacity-90">
            {body}
          </a>
        ) : (
          <span key={item.key} className="flex w-[120px] shrink-0 flex-col gap-1.5">
            {body}
          </span>
        );
      })}
    </div>
  );
}

/** Small facts side by side: a muted label over each value. */
export function RecordFacts({ facts }: { facts: Array<{ label: string; value: string; tone?: "warning" | "destructive" }> }) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2">
      {facts.map((fact) => (
        <div key={fact.label} className="flex flex-col gap-0.5">
          <dt className="text-[13px] leading-[18px] text-muted-foreground">{fact.label}</dt>
          <dd className={cn("text-[13px] leading-[18px]", fact.tone === "warning" ? "text-warning" : fact.tone === "destructive" ? "text-destructive" : "text-foreground")}>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A routine's last runs as small squares, oldest first, then a line about them. */
export function RecordRuns({ runs, line }: { runs: Array<{ id: string; ok: boolean; label: string }>; line: string }) {
  return (
    <div className="flex items-center gap-2.5">
      {runs.length ? (
        <span className="flex shrink-0 gap-1">
          {runs.map((run) => (
            <span key={run.id} title={run.label} className={cn("block size-2.5 rounded-[2px]", run.ok ? "bg-success" : "bg-destructive")} />
          ))}
        </span>
      ) : null}
      <span className="min-w-0 text-[13px] leading-[18px] text-muted-foreground">{line}</span>
    </div>
  );
}
