import { useImperativeHandle, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { growWithWords } from "@otterflo/ui/lib/grow-field";
import { HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { composing } from "@/lib/composing";

const isSendKey = (event: KeyboardEvent) => event.key === "Enter" && (event.metaKey || event.ctrlKey);

/**
 * A line of the page to write in, without a frame of its own: an icon, quiet words where the person's own
 * go, and what stands at its end. It grows with what is written. ↵ sends it, ⇧↵ makes a new line. ⌘↵ sends
 * it too: while someone writes here, it never presses the page's button.
 */
export function WordsLine({
  icon,
  label,
  value,
  onChange,
  onSend,
  sending = false,
  maxLength,
  fieldRef,
  children,
  className,
  iconClassName,
  fieldClassName,
}: {
  icon: IconSvgElement;
  /** What to write here. It is the field's name too. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  /** What was written is on its way: it stays, and nothing more goes out. */
  sending?: boolean;
  maxLength?: number;
  fieldRef?: Ref<HTMLTextAreaElement>;
  /** At its end: a microphone, the button that sends. */
  children?: ReactNode;
  className?: string;
  iconClassName?: string;
  fieldClassName?: string;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(fieldRef, () => field.current!, []);
  useLayoutEffect(() => (field.current ? growWithWords(field.current) : undefined), [value]);
  return (
    <div className={cn("flex min-w-0 items-start gap-2.5", className)} onClick={(event) => event.target === event.currentTarget && field.current?.focus()}>
      <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className={cn("pointer-events-none size-4 shrink-0 text-muted-foreground", iconClassName)} />
      <textarea
        ref={field}
        rows={1}
        dir="auto"
        value={value}
        readOnly={sending}
        maxLength={maxLength}
        aria-label={label}
        aria-busy={sending || undefined}
        placeholder={label}
        onChange={(event) => onChange(event.target.value)}
        // Taken on its way down: the page's button listens on what is around this line, so it would hear the key first.
        onKeyDownCapture={(event) => {
          if (isSendKey(event) && !composing(event.nativeEvent)) event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.altKey || composing(event.nativeEvent)) return;
          event.preventDefault();
          event.stopPropagation();
          if (!sending) onSend();
        }}
        className={cn("field-sizing-content max-h-60 min-w-0 flex-1 resize-none bg-transparent text-foreground outline-none placeholder:text-muted-foreground", fieldClassName)}
      />
      {children}
    </div>
  );
}
