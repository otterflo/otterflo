import type { MouseEvent, ReactNode } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import { openHere } from "../item-card";
import type { ProjectSplit } from "./record-facts";

/*
 * What an open record shows, under its name: the agent's note about it, a glance at the record
 * itself, then a button that goes there, sometimes a quiet second one, and a quiet fact. The pieces
 * below are the glances the kinds share.
 *
 * Actions only go somewhere: changing a record from its row (approving, trying again) isn't here.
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
  /** A quiet fact after the buttons: `Alex Morgan leads · Due Apr 2`. */
  meta?: string | null;
}

/** The agent's words in a card, a size smaller than in the answer around it. */
export const CARD_WORDS = "min-w-0 text-sm wrap-anywhere text-foreground [&_li]:text-sm/5 [&_p]:text-sm/5";

export function RecordPanel({ note, children, primary, secondary, meta }: RecordPanelProps) {
  // Under the row's 16px mark and the 10px after it.
  return (
    <div className="flex flex-col gap-2.5 pr-3 pb-3 pl-[38px]">
      {note ? (
        <div data-record-note="" className={cn(CARD_WORDS, "[&>div]:flex [&>div]:flex-col [&>div]:gap-2")}>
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
    className={cn(buttonVariants({ variant: main ? "outline" : "ghost", size: "sm" }), "no-underline")}
  >
    {action.label}
  </a>
);

/** The buttons, then the fact: at the right where there is room, else under them. */
export function RecordActions({ primary, secondary, meta }: Pick<RecordPanelProps, "primary" | "secondary" | "meta">) {
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      {primary || secondary ? (
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          {primary ? actionLink(primary, true) : null}
          {secondary ? actionLink(secondary, false) : null}
        </span>
      ) : null}
      {meta ? <span className="min-w-0 text-[12px] leading-4 wrap-anywhere text-muted-foreground">{meta}</span> : null}
    </div>
  );
}

// Glances --------------------------------------------------------------------------------------

/** An inset box: a doc's first lines, a chat's last message, a folder's first children. */
export function RecordInset({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex min-w-0 flex-col overflow-hidden rounded-md border border-line-subtle [&>*+*]:border-t [&>*+*]:border-line-subtle", className)}>{children}</div>;
}

/** A large picture of the record: a design's cover, an image. */
export function RecordPicture({ children }: { children: ReactNode }) {
  return <div className="flex h-[180px] items-center justify-center overflow-hidden rounded-md border border-line-subtle bg-canvas">{children}</div>;
}

/** A row inside an inset: a mark, a name and a quiet fact, 32 high, a hairline between rows. An `href` without `onOpen` leads out of the app. */
export function RecordInsetRow({ mark, name, fact, href, onOpen }: { mark?: ReactNode; name: string; fact?: string | null; href?: string | null; onOpen?: () => void }) {
  const body = (
    <>
      {mark ? <span className="flex w-4 shrink-0 items-center justify-center">{mark}</span> : null}
      <span title={name} className={cn("min-w-0 flex-1 truncate text-xs", mark ? "text-foreground" : "text-muted-foreground")}>
        {name}
      </span>
      {fact ? <span className="shrink-0 text-[12px] leading-4 text-muted-foreground">{fact}</span> : null}
    </>
  );
  const row = "flex min-h-8 shrink-0 items-center gap-2 px-2.5 pointer-coarse:min-h-11";
  if (!href) return <div className={row}>{body}</div>;
  const opens = onOpen ? { onClick: (event: MouseEvent<HTMLAnchorElement>) => openHere(event, onOpen) } : { target: "_blank", rel: "noopener noreferrer" };
  return (
    <a href={href} {...opens} className={cn(row, "no-underline outline-none hover:bg-accent focus-visible:bg-accent")}>
      {body}
    </a>
  );
}

/** Something that went wrong: the failure in plain words, and its detail in monospace. */
export function RecordErrorBox({ title, detail }: { title: string; detail?: string | null }) {
  return (
    <div role="note" className="flex min-w-0 flex-col gap-1 rounded-md bg-subtle px-3 py-2">
      <span className="text-sm wrap-anywhere text-destructive">{title}</span>
      {detail ? <span className="font-mono text-[12px] leading-4.5 wrap-anywhere text-muted-foreground">{detail}</span> : null}
    </div>
  );
}

/** In the colors of a task's own status marks. */
const SPLIT: Array<{ key: keyof ProjectSplit; label: string; color: string }> = [
  { key: "done", label: "done", color: "bg-status-done" },
  { key: "review", label: "in review", color: "bg-review" },
  { key: "progress", label: "in progress", color: "bg-status-progress" },
  { key: "todo", label: "to do", color: "bg-meter-track" },
];

/** A project's tasks as one bar, split by where they stand, with the counts under it. */
export function RecordStatusBar({ split }: { split: ProjectSplit }) {
  const parts = SPLIT.filter((part) => split[part.key] > 0);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-[3px] forced-color-adjust-none" role="presentation">
        {parts.length ? parts.map((part) => <span key={part.key} className={cn("block h-full", part.color)} style={{ flexGrow: split[part.key], flexBasis: 0 }} />) : <span className="block h-full flex-1 bg-meter-track" />}
      </div>
      <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-[12px] leading-4 text-muted-foreground tabular-nums">
        {parts.map((part) => (
          <span key={part.key} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-1.5 rounded-full forced-color-adjust-none", part.color)} />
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
            <span className="flex h-[76px] w-full items-center justify-center overflow-hidden rounded-md border border-line-subtle bg-canvas">{item.picture}</span>
            <span title={item.name} className="truncate text-[12px] leading-4 text-muted-foreground">
              {item.name}
            </span>
          </>
        );
        const box = "flex w-[120px] min-w-0 shrink-0 flex-col gap-1.5";
        return item.href && item.onOpen ? (
          <a key={item.key} href={item.href} onClick={(event) => openHere(event, item.onOpen!)} className={cn(box, "no-underline outline-none hover:opacity-90 focus-visible:opacity-90")}>
            {body}
          </a>
        ) : (
          <span key={item.key} className={box}>
            {body}
          </span>
        );
      })}
    </div>
  );
}

/** Small facts side by side: a quiet name over each. */
export function RecordFacts({ facts }: { facts: Array<{ label: string; value: string }> }) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2.5">
      {facts.map((fact) => (
        <div key={fact.label} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-[12px] leading-4 text-muted-foreground">{fact.label}</dt>
          <dd className="text-sm wrap-anywhere text-foreground">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A routine's last runs as small squares, oldest first, then a line about them. */
export function RecordRuns({ runs, line }: { runs: Array<{ id: string; ok: boolean; label: string }>; line: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
      {runs.length ? (
        <span className="flex shrink-0 gap-1 forced-color-adjust-none">
          {runs.map((run) => (
            <span key={run.id} data-run-ok={run.ok} title={run.label} className={cn("block size-2.5 rounded-[2px]", run.ok ? "bg-success" : "bg-destructive")} />
          ))}
        </span>
      ) : null}
      <span className="min-w-0 text-[12px] leading-4 text-muted-foreground">{line}</span>
    </div>
  );
}
