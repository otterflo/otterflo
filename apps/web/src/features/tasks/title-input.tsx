import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { growWithWords } from "@otterflo/ui/lib/grow-field";
import { cn } from "@otterflo/ui/lib/utils";
import { composing } from "@/lib/composing";

/**
 * A page's title, edited in place: ↵ or leaving it saves (a task's title renames its file, a project's
 * name its folder), Esc puts it back. A long one wraps, so all of it shows, and is still one line of text.
 */
export function TitleInput({
  title,
  disabled,
  onSave,
  label = "Title",
  maxLength = 200,
  className,
}: {
  title: string;
  disabled: boolean;
  onSave: (title: string) => void;
  label?: string;
  maxLength?: number;
  className?: string;
}) {
  const [draft, setDraft] = useState(title);
  const editing = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing.current) setDraft(title);
  }, [title]);
  useLayoutEffect(() => (field.current ? growWithWords(field.current) : undefined), [draft]);

  const commit = () => {
    editing.current = false;
    const next = draft.trim();
    if (next && next !== title) onSave(next);
    else setDraft(title);
  };

  return (
    <>
      {/* A field is no heading, and a page without one has no name to those who hear it. */}
      <h1 className="sr-only">{title}</h1>
      <textarea
        ref={field}
        rows={1}
        dir="auto"
        aria-label={label}
        value={draft}
        readOnly={disabled}
        maxLength={maxLength}
        onFocus={() => {
          editing.current = true;
        }}
        onChange={(event) => setDraft(event.target.value.replace(/\s*\n\s*/g, " "))}
        onBlur={commit}
        onKeyDown={(event) => {
          // A key that belongs to a word being typed in Japanese or Chinese neither saves nor puts back.
          if (composing(event.nativeEvent)) return;
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            editing.current = false;
            setDraft(title);
            requestAnimationFrame(() => (event.target as HTMLTextAreaElement).blur());
          }
        }}
        className={cn(
          "block field-sizing-content w-full min-w-0 resize-none overflow-hidden bg-transparent text-[26px] leading-8 font-semibold tracking-[-0.02em] wrap-anywhere text-foreground outline-none placeholder:text-muted-foreground read-only:cursor-default",
          className,
        )}
        placeholder="Untitled"
      />
    </>
  );
}
