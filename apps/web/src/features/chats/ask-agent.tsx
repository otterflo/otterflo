import { QUIET_LINKS, TALL_LINKS } from "@otterflo/ui/lib/quiet-links";
import { cn } from "@otterflo/ui/lib/utils";
import type { DraftStore } from "./drafts";
import { namesIn } from "./mention";
import { WordButton } from "./sent-while-working";

/*
 * In a chat other people write in, an agent answers who names it (./who-answers.ts). A message that
 * was for the people and that nobody has answered can still go to the agent: its name in the box is
 * where that starts.
 */

/** Puts the agent's name before what is typed in the chat's box, and the person goes on there. */
export function nameInBox(drafts: DraftStore, chatId: string, name: string): void {
  const { text } = drafts.get(chatId);
  if (namesIn(text, [{ name }]).length === 0) drafts.write(chatId, `@${name} ${text.trimStart()}`);
  drafts.focus(chatId);
}

/** Under that message: there on hover and for the keyboard, always on touch. Its room is there from the start. */
export function AskAgent({ name, onAsk }: { name: string; onAsk: () => void }) {
  return (
    <div
      className={cn(
        "-mt-0.5 -mb-3 flex h-5 items-center text-[12px] leading-4 text-muted-foreground opacity-0 transition-opacity group-hover/said:opacity-100 has-[:focus-visible]:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100",
        QUIET_LINKS,
        TALL_LINKS,
      )}
    >
      <WordButton title={`Puts @${name} in your message, so ${name} answers it`} onClick={onAsk}>
        Ask {name}
      </WordButton>
    </div>
  );
}
