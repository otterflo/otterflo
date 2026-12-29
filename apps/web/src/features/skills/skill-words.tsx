import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { growWithWords } from "@otterflo/ui/lib/grow-field";
import { cn } from "@otterflo/ui/lib/utils";
import { composing } from "@/lib/composing";

/**
 * A line of a skill's page that is typed in place, its title or when to use it: it saves while it is
 * typed. One that is left empty shows its last words again, since agents need both.
 */
export function WordsField({
  label,
  value,
  canEdit,
  maxLength,
  placeholder,
  selected = false,
  onChange,
  onEnter,
  onLeave,
  className,
}: {
  label: string;
  value: string;
  canEdit: boolean;
  maxLength: number;
  placeholder: string;
  /** It opens with all of its words selected: a skill that was just made. */
  selected?: boolean;
  onChange: (words: string) => void;
  onEnter: () => void;
  onLeave: () => void;
  className?: string;
}) {
  // What stands in the field, with a space at its end; null while the cursor is elsewhere.
  const [typed, setTyped] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const shown = typed ?? value;
  useLayoutEffect(() => (field.current ? growWithWords(field.current) : undefined), [shown]);
  useEffect(() => {
    if (!selected) return;
    field.current?.focus();
    field.current?.select();
  }, [selected]);
  return (
    <textarea
      ref={field}
      rows={1}
      dir="auto"
      aria-label={label}
      value={shown}
      readOnly={!canEdit}
      maxLength={maxLength}
      placeholder={placeholder}
      spellCheck
      onChange={(event) => {
        const next = event.target.value.replace(/\s*\n\s*/g, " ");
        setTyped(next);
        if (next.trim()) onChange(next.trim());
      }}
      onBlur={() => {
        setTyped(null);
        onLeave();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || composing(event.nativeEvent)) return;
        event.preventDefault();
        onEnter();
      }}
      className={cn(
        "block field-sizing-content w-full min-w-0 resize-none overflow-hidden bg-transparent wrap-anywhere text-foreground outline-none placeholder:text-muted-foreground read-only:cursor-default",
        className,
      )}
    />
  );
}
