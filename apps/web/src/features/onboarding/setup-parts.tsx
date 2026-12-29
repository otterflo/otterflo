import { Link } from "@tanstack/react-router";
import { useEffect, useRef, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { paint } from "@otterflo/ui/lib/color-pair";
import { cn } from "@otterflo/ui/lib/utils";
import { includedSpentMessage } from "@/features/spend/included";
import { composing } from "@/lib/composing";
import { at, pathIn } from "@/lib/links";
import { failureText } from "@/lib/http/failure-text";

/*
 * What a new company's two steps share: the fields, the green mark, and the sheet's foot.
 */

/** A field of the two steps, on the box around its input: the main color's edge while somebody types in it. */
export const SETUP_FIELD =
  "border border-line-raised bg-field transition-[border-color,box-shadow] has-[input:focus-visible]:border-primary has-[input:focus-visible]:shadow-[inset_0_0_0_0.5px_var(--primary)]";

/** On top of that, when what is in it can't be used: it stays red while somebody types. */
export const SETUP_FIELD_WRONG = "border-destructive has-[input:focus-visible]:border-destructive has-[input:focus-visible]:shadow-[inset_0_0_0_0.5px_var(--destructive)]";

/** In a small window over the page: Enter is done with it, and ⌘↵ goes on with the page as well, whose own keys don't reach in there. */
export function doneOnEnter(event: KeyboardEvent, close: () => void, goOn: () => void): void {
  if (event.key !== "Enter" || composing(event.nativeEvent)) return;
  event.preventDefault();
  close();
  if (event.metaKey || event.ctrlKey) goOn();
}

/** Escape leaves a field first; only then it is the page's. Heard before the page's own keys. */
export function leaveOnEscape(event: KeyboardEvent<HTMLInputElement>): void {
  if (event.key !== "Escape" || composing(event.nativeEvent)) return;
  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.blur();
}

/**
 * The fields are out of reach while Continue is on its way (`inert`), and the focus goes with them.
 * Once they are back, so is the focus. The function notes where it is: call it before they go.
 */
export function useFocusBack(busy: boolean): () => void {
  const from = useRef<Element | null>(null);
  useEffect(() => {
    if (busy) return;
    if (from.current instanceof HTMLElement && document.activeElement === document.body) from.current.focus({ preventScroll: true });
    from.current = null;
  }, [busy]);
  return () => {
    from.current = document.activeElement;
  };
}

/** A quiet action in a line of text. On a phone it is as high as a finger needs, and takes less room than that. */
export function TextButton({ className, ...props }: Omit<ComponentProps<typeof Button>, "variant" | "size">) {
  return <Button variant="link" className={cn("h-4 rounded-xs p-0 max-sm:-my-2 max-sm:h-11", className)} {...props} />;
}

/** Something that went through: a website that was read, an invitation that is out. */
export function DoneMark({ size = 22, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" aria-hidden className={cn("shrink-0", className)}>
      <circle cx="8" cy="8" r="7" {...paint({ fill: ["#278550", "#4CC38A"] })} />
      <path d="M5 8.3L7.2 10.4L11 6.2" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" {...paint({ stroke: ["#FFFFFF", "#14311F"] })} />
    </svg>
  );
}

/** The foot of the sheet: which of the two steps this is, what went wrong, and the buttons. */
export function SetupFoot({ step, problem, children, className }: { step: 1 | 2; problem?: ReactNode; children: ReactNode; className?: string }) {
  const bar = "h-[5px] w-7 rounded-[3px]";
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-3", className)}>
      <span role="img" aria-label={`Step ${step} of 2`} className="flex h-10 shrink-0 items-center gap-1.5 max-sm:h-3">
        <span className={cn(bar, "bg-primary")} />
        <span className={cn(bar, step === 2 ? "bg-primary" : "bg-line-raised forced-colors:border")} />
      </span>
      {/* Always there, so that a screen reader hears what comes into it. */}
      <div role="alert" className="min-w-40 flex-1 text-xs text-destructive [overflow-wrap:anywhere] empty:min-w-0 max-sm:order-first max-sm:basis-full max-sm:empty:hidden">
        {problem}
      </div>
      <div className="flex items-center justify-end gap-2.5 max-sm:basis-full max-sm:flex-wrap max-sm:[&>*]:h-11 max-sm:[&>*]:flex-1">{children}</div>
    </div>
  );
}

/** Why something didn't go through. When the included AI is used up, with the way to a model of the workspace's own. */
export function SetupProblem({ error, fallback, slug }: { error: unknown; fallback: string; slug: string | undefined }) {
  const spent = includedSpentMessage(error);
  const message = spent ?? failureText(error, fallback);
  return (
    <p className="text-xs text-destructive">
      {message}
      {spent && slug ? (
        <>
          {" "}
          <Link to={pathIn(slug, at.settings("models"))} className="font-medium text-link outline-none hover:underline focus-visible:underline">
            Settings › Models
          </Link>
        </>
      ) : null}
    </p>
  );
}
