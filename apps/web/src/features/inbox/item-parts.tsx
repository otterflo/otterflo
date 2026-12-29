import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button, type ButtonProps } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { composing } from "@otterflo/ui/lib/composing";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { errorText } from "@/features/chats/format";
import { FOOTER } from "./item-page";

/*
 * What the pages of the Inbox's kinds have in common: how an answer goes to the server, the buttons,
 * and the field for a word along with a no.
 */

/**
 * One answer at a time: while one is on its way the others are off, and it can't be given twice. One
 * that couldn't be given leaves the item as it is and says why, in the server's own words.
 */
export function useAnswer(onAnswered: () => void) {
  const [answering, setAnswering] = useState<string | null>(null);
  const going = useRef(false);
  /** `why`: in place of the server's words, when the app has better ones. `settled`: given or not, what to ask the server for again. */
  const answer = async (
    name: string,
    work: () => Promise<unknown>,
    { failed, why, settled }: { failed: string | ((error: unknown) => string); why?: (error: unknown) => string | null; settled?: () => void },
  ) => {
    if (going.current) return;
    going.current = true;
    setAnswering(name);
    try {
      await work();
      onAnswered();
    } catch (error) {
      toast.error(typeof failed === "string" ? failed : failed(error), { description: why?.(error) ?? errorText(error) });
    } finally {
      going.current = false;
      setAnswering(null);
      settled?.();
    }
  };
  /** For the button of this answer. */
  const state = (name: string) => ({ loading: answering === name, disabled: answering !== null && answering !== name });
  return { answer, answering, state };
}

/** The page's main answer, the one filled button: ⌘↵. */
export const MainAnswer = (props: Omit<ButtonProps, "size" | "variant">) => <Button size="page" shortcut="mod+enter" {...props} />;

/** Every other answer. */
export const OtherAnswer = (props: Omit<ButtonProps, "size">) => <Button size="page" variant="outline" {...props} />;

/** What somebody wrote, as they wrote it. */
export function Quote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <blockquote dir="auto" className={cn("border-l-2 border-line-raised pl-3 text-base leading-[26px] wrap-anywhere whitespace-pre-wrap text-foreground", className)}>
      {children}
    </blockquote>
  );
}

/** A quiet line of the app's own in a sheet. */
export const Aside = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn("text-sm wrap-anywhere text-muted-foreground", className)}>{children}</p>;

/**
 * A word to go with an answer, in the place of the answers. It may stay empty. ⌘⌫ opened it for a no,
 * and pressed again in the empty field says no without one, unless it is still held down.
 */
export function NoteAnswer({
  label,
  placeholder,
  maxLength,
  send,
  variant = "destructive",
  sending,
  onSend,
  onBack,
}: {
  label: string;
  placeholder: string;
  maxLength: number;
  /** The button's word: "Deny". */
  send: string;
  variant?: ButtonProps["variant"];
  sending: boolean;
  onSend: (note: string) => void;
  onBack: () => void;
}) {
  const [note, setNote] = useState("");
  const platform = useKbdPlatform();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!sending) onSend(note);
  };
  return (
    <form data-slot="item-footer" onSubmit={submit} className={cn(FOOTER, "flex min-w-0 flex-wrap items-center gap-2")}>
      <Input
        autoFocus
        dir="auto"
        aria-label={label}
        placeholder={placeholder}
        value={note}
        maxLength={maxLength}
        disabled={sending}
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={(event) => {
          // The Enter that ends a word being composed isn't one that sends.
          if (event.key === "Enter" && composing(event.nativeEvent)) return event.preventDefault();
          if (variant !== "destructive" || note || event.repeat || !matchesShortcut(event.nativeEvent, "mod+backspace", platform)) return;
          event.preventDefault();
          onSend("");
        }}
        className="h-9 min-w-0 flex-[1_1_220px] rounded-[9px] text-sm"
      />
      <Button type="button" size="page" variant="ghost" shortcut="escape" disabled={sending} onClick={onBack}>
        Cancel
      </Button>
      <KeyTooltip keys="enter">
        <Button type="submit" size="page" variant={variant} loading={sending}>
          {send}
        </Button>
      </KeyTooltip>
    </form>
  );
}
