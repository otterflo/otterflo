import { Fragment, type ComponentProps } from "react";
import { askable } from "@otterflo/ui/components/ask-button";
import { pointedRing } from "@otterflo/ui/components/pointed";
import { showCutText } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import type { StartWords } from "./past";
import type { Tone } from "./results";

/** Words about a run, by their tone. */
export const TONES: Record<Tone, string> = { quiet: "text-muted-foreground", failed: "text-destructive", waiting: "text-tag-amber-foreground" };

/** What came of a start, each part of it in its own tone. */
export function Words({ words: { text, tone, parts } }: { words: StartWords }) {
  if (!parts) return <span className={TONES[tone]}>{text}</span>;
  return parts.map((part, index) => (
    <Fragment key={part.text}>
      {index ? ", " : null}
      <span className={TONES[part.tone]}>{part.text}</span>
    </Fragment>
  ));
}

/** The one thing in a row that is pressed by a click anywhere on it. What else can be pressed there lies over it (`z-10`). */
export const ROW_CONTROL = "rounded-sm text-start outline-none after:absolute after:inset-y-0 after:-inset-x-2 after:rounded-lg";

/** A row of a list on a routine's page, with the line over it. The ground under the pointer reaches past it on both sides, as in every list of a page. */
export function Row({
  isShown = false,
  opens = false,
  pointed = false,
  className,
  children,
  ...props
}: ComponentProps<"li"> & {
  isShown?: boolean;
  /** A click on it leads somewhere. */
  opens?: boolean;
  pointed?: boolean;
}) {
  return (
    <li
      onPointerEnter={showCutText}
      className={cn(
        askable,
        "isolate min-w-0 border-t border-line-subtle text-sm [--row:transparent]",
        "before:absolute before:inset-y-0 before:-inset-x-2 before:-z-1 before:rounded-lg before:bg-(--row)",
        opens && "hover:[--row:var(--accent)] has-[:focus-visible]:[--row:var(--accent)] pointer-coarse:min-h-11",
        isShown && "[--row:var(--selected-row)] hover:[--row:var(--selected-row)]",
        className,
      )}
      {...props}
    >
      {children}
      {pointed ? <span aria-hidden className={cn("pointer-events-none absolute inset-y-0 -inset-x-2 rounded-lg", pointedRing)} /> : null}
    </li>
  );
}
