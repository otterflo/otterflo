import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { composing } from "@otterflo/ui/lib/composing";
import { growWithWords } from "@otterflo/ui/lib/grow-field";
import { cn } from "@otterflo/ui/lib/utils";
import { GithubMark } from "@/features/github/pull/bits";
import { showsAsText } from "@/features/github/pull/format";
import type { PullAbility, PullViewer } from "@/features/github/pull/types";

/** GitHub takes no longer comment. */
const LONGEST = 60_000;

/**
 * Where somebody writes something that goes to GitHub: a comment on a change or on a line, an answer. It
 * says who it goes out as. ⌘↵ sends it, and Esc puts it away where it can be. Those two keys are its own:
 * on the page around it ⌘↵ merges.
 */
export function CommentField({
  value,
  onChange,
  onSend,
  onCancel,
  label,
  send = "Comment",
  viewer,
  ability,
  sending = false,
  autoFocus = false,
  low = false,
  children,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onCancel?: () => void;
  /** The field's name and its placeholder: "Add a comment on line 42". */
  label: string;
  send?: string;
  viewer: PullViewer;
  /** Whether this person may, and as whom it goes out. */
  ability: PullAbility | undefined;
  sending?: boolean;
  autoFocus?: boolean;
  /** One line high until there are words, for an answer. */
  low?: boolean;
  /** Under the field: what went wrong. */
  children?: ReactNode;
  className?: string;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => (field.current ? growWithWords(field.current) : undefined), [value]);
  const blocked = ability?.allowed ? null : (ability?.reason ?? "You can't write here.");
  const ready = value.trim() !== "" && !sending && !blocked;
  const onKeyDown = (event: KeyboardEvent) => {
    const sends = event.key === "Enter" && (event.metaKey || event.ctrlKey);
    if ((!sends && !(event.key === "Escape" && onCancel)) || composing(event.nativeEvent)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!sends) onCancel?.();
    else if (ready) onSend();
  };
  const as = showsAsText(viewer, ability);
  const button = (
    <Button disabled={!ready} loading={sending} onClick={onSend}>
      {send}
    </Button>
  );
  return (
    <div onKeyDownCapture={onKeyDown} className={cn("flex min-w-0 flex-col rounded-[10px] border border-input bg-field focus-within:border-border-focus", className)}>
      <textarea
        ref={field}
        autoFocus={autoFocus}
        rows={1}
        dir="auto"
        aria-label={label}
        placeholder={label}
        value={value}
        maxLength={LONGEST}
        readOnly={sending}
        onChange={(event) => onChange(event.target.value)}
        className={cn("block field-sizing-content max-h-80 w-full resize-none bg-transparent px-3 pt-2.5 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground", low && !value ? "pb-2.5" : "min-h-16")}
      />
      {low && !value ? null : (
        <div className="flex min-w-0 flex-col gap-1.5 p-1.5 pl-3">
          {children}
          <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            {ability?.actsAs === "person" ? <GithubMark className="size-3.5" /> : null}
            <span className="min-w-0 flex-1 truncate text-[12px] leading-4">{as}</span>
            {onCancel ? (
              <Button variant="ghost" disabled={sending} onClick={onCancel}>
                Cancel
              </Button>
            ) : null}
            {blocked ? (
              <Tooltip>
                <TooltipTrigger render={<span>{button}</span>} />
                <TooltipContent>{blocked}</TooltipContent>
              </Tooltip>
            ) : (
              button
            )}
          </div>
        </div>
      )}
    </div>
  );
}
