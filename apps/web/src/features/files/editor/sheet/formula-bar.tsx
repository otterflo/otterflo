import type { FocusEvent, KeyboardEvent, Ref } from "react";
import { HugeiconsIcon, PencilEdit02Icon, SquareLock02Icon } from "@otterflo/ui/lib/icons";

/*
 * The formula bar (W67, W69b): the selected cell's name, then its value. In an editable table the
 * value is a text box with a pencil, and typing there edits the cell; a read-only table shows a
 * lock instead.
 */

export function FormulaBar({
  name,
  value,
  editable,
  inputRef,
  editing = false,
  onStartEditing,
  onChange,
  onKeyDown,
  onBlur,
}: {
  /** "B14", or "" with nothing selected. */
  name: string;
  /** The selected cell's value, or the text being typed. */
  value: string;
  editable: boolean;
  inputRef?: Ref<HTMLTextAreaElement>;
  editing?: boolean;
  onStartEditing?: () => void;
  onChange?: (value: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onBlur?: (event: FocusEvent<HTMLTextAreaElement>) => void;
}) {
  return (
    <div className="flex h-7 shrink-0 items-center border-y border-border">
      <div className="flex h-full w-12 shrink-0 items-center justify-center border-r border-border text-xs font-semibold text-foreground">
        {name}
      </div>
      <div className="flex h-full w-7.5 shrink-0 items-center justify-center text-muted-foreground">
        <HugeiconsIcon
          icon={editable ? PencilEdit02Icon : SquareLock02Icon}
          strokeWidth={1.75}
          aria-label={editable ? undefined : "Read-only"}
          aria-hidden={editable || undefined}
          className="size-[13px]"
        />
      </div>
      {editable ? (
        <textarea
          ref={inputRef}
          data-sheet-editor=""
          aria-label={name ? `Value of ${name}` : "Value"}
          value={value}
          disabled={!name}
          rows={1}
          wrap="off"
          spellCheck={false}
          onFocus={() => {
            if (!editing) onStartEditing?.();
          }}
          onChange={(event) => onChange?.(event.target.value)}
          onKeyDown={onKeyDown}
          onBlur={onBlur}
          className="h-full min-w-0 flex-1 resize-none overflow-hidden bg-transparent py-[5px] pr-3 text-sm leading-[18px] whitespace-pre text-foreground caret-tint-foreground outline-none"
        />
      ) : (
        <span className="min-w-0 flex-1 truncate pr-3 text-sm text-muted-foreground">{value}</span>
      )}
    </div>
  );
}
