import { TreeRowInput } from "@otterflo/ui/components/tree";
import { composing } from "@otterflo/ui/lib/composing";
import { useRef } from "react";
import { giveKeyboardBack } from "../canvas/keyboard";

/**
 * Renaming in place, a layer or an artboard: ↵ or leaving saves, Esc doesn't. Gets the name without the
 * spaces around it, or null for Esc.
 */
export function RenameField({ initial, onDone, tree = false }: { initial: string; onDone: (value: string | null) => void; /** In a row of the tree. */ tree?: boolean }) {
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value === null ? null : value.trim());
  };
  const props = {
    autoFocus: true,
    defaultValue: initial,
    "aria-label": "Name",
    onClick: (event: React.MouseEvent) => event.stopPropagation(),
    onFocus: (event: React.FocusEvent<HTMLInputElement>) => event.currentTarget.select(),
    onBlur: (event: React.FocusEvent<HTMLInputElement>) => finish(event.currentTarget.value),
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
      event.stopPropagation();
      if ((event.key !== "Enter" && event.key !== "Escape") || composing(event.nativeEvent)) return;
      finish(event.key === "Enter" ? event.currentTarget.value : null);
      giveKeyboardBack(event.currentTarget.parentElement);
    },
  };
  if (tree) return <TreeRowInput {...props} />;
  return (
    <input
      {...props}
      spellCheck={false}
      className="h-5 min-w-0 flex-1 rounded-[4px] border border-border-focus bg-field px-1 text-sm text-foreground outline-none"
    />
  );
}
