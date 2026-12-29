import { AskLine } from "@otterflo/ui/components/empty-state";
import { toast } from "@otterflo/ui/components/sonner";
import { useEmptyPage } from "@/features/chats/beside/about";
import { columnBox } from "@/features/chats/beside/box";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { useAskHere } from "@/features/chats/beside/use-ask-here";
import { errorText } from "@/features/chats/format";
import { useTabWords } from "@/lib/tab-words";
import { useCanMake } from "./can-make";

/**
 * The line to ask in on a page with nothing on it yet, in `EmptyState`'s `ask`. Its words stand there
 * ready to go. They start a chat of their own beside the page, whatever chat is there, and the person
 * stays where they are. What stops them is said in that chat, and the line keeps them.
 *
 * It isn't there for someone who can only read (./can-make.ts).
 */
export function AskFirst({
  words,
  focusId,
  label,
}: {
  /** Something anybody could ask for: an empty page has nothing to go by. "Make a plan for this week". */
  words: string;
  /** The folder the chat works in: a team's root or a project's folder, by its node id. */
  focusId?: string;
  /** The line's name for screen readers. */
  label?: string;
}) {
  const ask = useAskHere();
  const able = useCanMake()(focusId);
  useEmptyPage(able);
  const [typed, setTyped] = useTabWords(`empty.${label ?? words}.${focusId ?? ""}`);
  if (!able) return null;

  const send = async (text: string) => {
    try {
      await ask({ text, focusId, fresh: true });
    } catch (error) {
      // The new chat says above its box why a message couldn't go. This is for one that never got there.
      const box = columnBox.get();
      if (box?.chat !== NEW_CHAT || !box.ready) toast.error("Couldn't send it", { description: errorText(error) });
      throw error;
    }
  };
  return <AskLine value={words} typed={typed} onTyped={setTyped} onSend={send} label={label} />;
}
