import type { ComponentProps, ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Face } from "@otterflo/ui/components/face";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";

/**
 * A person in a window that says who has something: their face, their name, a quiet line about them, and
 * at the right what they may do. 48 high, in a `<ul>`.
 *
 * `<PersonRow name={person.name} picture={person.image} line={person.email}>Can view</PersonRow>`
 */
export function PersonRow({
  name,
  picture,
  you = false,
  line,
  children,
  className,
  ...props
}: Omit<ComponentProps<"li">, "children"> & {
  name: string;
  picture?: string | null;
  /** It is the one who looks: "(you)" after the name. */
  you?: boolean;
  /** Their address, or how they got it: 12px, in gray. */
  line?: string;
  /** What stands at the right: a menu, or `MayWords`. */
  children?: ReactNode;
}) {
  return (
    <li className={cn("flex h-12 shrink-0 items-center gap-3", className)} {...props}>
      <Face name={name} picture={picture} size={30} aria-hidden />
      <span onPointerEnter={showCutText} className="flex min-w-0 flex-1 flex-col">
        <span {...CUT} className="truncate text-sm font-medium text-foreground">
          {name}
          {you ? <span className="font-normal text-muted-foreground"> (you)</span> : null}
        </span>
        {line ? (
          <span {...CUT} className="truncate text-[12px] leading-4 text-muted-foreground">
            {line}
          </span>
        ) : null}
      </span>
      {children}
    </li>
  );
}

/** What somebody may do where it can't be changed: the words of the menu, in its place. */
export function MayWords({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("shrink-0 px-2 text-sm text-muted-foreground", className)}>{children}</span>;
}

/** In the place of people who couldn't be read. The rest of the window goes on without them. */
export function PeopleError({ children, onRetry, retrying }: { children: ReactNode; onRetry: () => void; retrying: boolean }) {
  return (
    <p role="alert" className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
      {children}
      <Button variant="link" className="h-auto px-0" loading={retrying} onClick={onRetry}>
        Try again
      </Button>
    </p>
  );
}
