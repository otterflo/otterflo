import { useLayoutEffect, useRef, useState } from "react";
import { AskHere } from "@otterflo/ui/components/ask-here";
import { toast } from "@otterflo/ui/components/sonner";
import { columnBox } from "@/features/chats/beside/box";
import { useAskHere } from "@/features/chats/beside/use-ask-here";
import { errorText } from "@/features/chats/format";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { Asking } from "./asking";

/** What someone typed at a line and didn't send yet, by the person and the line: the box goes away, the words don't. */
const typed = new Map<string, string>();

/** The small message box at a line that was pointed at. It takes the cursor. */
export function AskLine({
  line,
  asking,
  onAsked,
  onCancel,
}: {
  /** The line's id: its words are kept under it. */
  line: string;
  asking: Asking;
  /** The question is in the chat. */
  onAsked: () => void;
  onCancel: () => void;
}) {
  const ask = useAskHere();
  const { me } = useActiveWorkspace();
  const kept = `${me.user.id} ${line}`;
  const field = useRef<HTMLTextAreaElement>(null);
  const [words, setWords] = useState(() => typed.get(kept) ?? "");
  const [sending, setSending] = useState(false);
  const { about, chatId, focusId } = asking;

  useLayoutEffect(() => {
    // The browser would put the field in the middle of the page.
    field.current?.focus({ preventScroll: true });
    field.current?.form?.scrollIntoView({ block: "nearest" });
  }, []);

  async function send() {
    setSending(true);
    try {
      await ask({ text: words.trim(), about, chatId, ...(focusId ? { focusId } : {}) });
      typed.delete(kept);
      onAsked();
    } catch (error) {
      setSending(false);
      // A chat says above its box why a message couldn't go. This is for one that never got there.
      if (!columnBox.get()?.ready) toast.error("Couldn't send it", { description: errorText(error) });
    }
  }

  const placeholder = about.placeholder ?? "Ask for a change";
  return (
    <AskHere
      inputRef={field}
      value={words}
      onChange={(next) => {
        if (next) typed.set(kept, next);
        else typed.delete(kept);
        setWords(next);
      }}
      onSend={() => void send()}
      onCancel={onCancel}
      sending={sending}
      placeholder={placeholder}
      label={`${placeholder}: ${about.label}`}
      className="scroll-my-4"
    />
  );
}
