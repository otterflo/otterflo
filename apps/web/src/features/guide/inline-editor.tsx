import { Button } from "@otterflo/ui/components/button";
import { Textarea } from "@otterflo/ui/components/textarea";
import { cn } from "@otterflo/ui/lib/utils";
import { limitText } from "@/features/instructions/model";
import type { StoredScope } from "@/features/instructions/types";
import { composing } from "@/lib/composing";

/** Text edited where it is shown, in the size it is read in: ⌘↵ saves, Esc puts it back. */
export function InlineEditor({
  label,
  initial,
  words: draft,
  onWords,
  limit,
  placeholder,
  saving,
  onSave,
  onCancel,
  className,
}: {
  label: string;
  /** What stands there now. */
  initial: string;
  /** What is written in its place, which whoever shows this keeps. */
  words: string;
  onWords: (words: string) => void;
  limit: StoredScope | "team";
  placeholder: string;
  saving: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
  /** The size it is read in, where that isn't the Guide's. */
  className?: string;
}) {
  const count = limitText(limit, draft);
  const save = () => {
    if (!count.over && draft !== initial) onSave(draft);
  };
  return (
    <div className="mt-1 flex flex-col gap-2 rounded-xl border border-border-focus bg-field p-2">
      <Textarea
        autoFocus
        aria-label={label}
        value={draft}
        placeholder={placeholder}
        onChange={(event) => onWords(event.target.value)}
        onKeyDown={(event) => {
          if (composing(event.nativeEvent)) return;
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            save();
          } else if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        className={cn("max-h-[60vh] min-h-[140px] border-none bg-transparent px-1.5 py-1 text-[16px] leading-[26px] focus-visible:border-none", className)}
      />
      <div className="flex items-center gap-2 px-1.5 pb-0.5">
        <span className={cn("text-xs tabular-nums", count.over ? "font-medium text-destructive" : "text-muted-foreground")}>{count.text}</span>
        <span className="flex-1" />
        <Button variant="ghost" shortcut="escape" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
        <Button shortcut="mod+enter" loading={saving} disabled={count.over || draft === initial} onClick={save}>
          Save
        </Button>
      </div>
    </div>
  );
}
