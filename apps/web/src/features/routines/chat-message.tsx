import { useId, useState } from "react";
import { HugeiconsIcon, ArrowDown01Icon, ArrowRight01Icon } from "@otterflo/ui/lib/icons";
import type { Message } from "@/lib/api/types";
import { ChatLine, ForChip, LineHeader } from "@/features/chats/chat-lines";
import { RoutineTile, TRIGGER_ICONS } from "./bits";
import { FIRING_KIND_WORDS } from "./display";
import { splitRoutineMessage } from "./messages";

/**
 * A routine's message in its chat: the routine's mark and name for its owner, what fired it, the
 * instruction, and the trigger's data folded away (it is data the agent was told not to follow).
 */
export function RoutineMessage({ message, viewerId }: { message: Message; viewerId: string }) {
  const parts = splitRoutineMessage(message.content);
  const [open, setOpen] = useState(false);
  const id = useId();
  const name = message.author.agent?.name ?? "Routine";
  return (
    <ChatLine mark={<RoutineTile />}>
      <LineHeader name={name} at={message.createdAt}>
        <ForChip name={message.author.name} isViewer={message.author.userId === viewerId} />
        {parts.trigger ? (
          <span className="flex h-5 shrink-0 items-center gap-1 rounded-sm bg-muted px-1.5 text-2xs font-medium text-muted-foreground">
            <HugeiconsIcon icon={TRIGGER_ICONS[parts.trigger]} strokeWidth={2} aria-hidden className="size-3" />
            {FIRING_KIND_WORDS[parts.trigger]}
          </span>
        ) : null}
      </LineHeader>
      <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{parts.instruction}</p>
      {parts.data ? (
        <div className="flex flex-col items-start gap-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((value) => !value)}
            className="flex h-5 items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
          >
            <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
            What started it
          </button>
          {open ? (
            <pre id={id} className="max-h-60 w-full overflow-auto rounded-md border border-border bg-muted px-3 py-2 font-mono text-xs leading-4.5 whitespace-pre-wrap text-foreground">
              {parts.data}
            </pre>
          ) : null}
        </div>
      ) : null}
    </ChatLine>
  );
}
