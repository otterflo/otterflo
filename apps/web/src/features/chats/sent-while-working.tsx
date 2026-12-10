import { Button } from "@otterflo/ui/components/button";
import { ArrowTurnDownIcon, Cancel01Icon, Clock01Icon, HugeiconsIcon, Message01Icon } from "@otterflo/ui/lib/icons";
import type { Message } from "@/lib/api/types";
import { Markdown } from "@/lib/markdown";
import { ChatLine, LineAttachments, LineHeader, PersonMark } from "./chat-lines";
import { type RunMessageBlock, waitingLabel } from "./run-messages";

/*
 * A person's messages sent while an agent worked (./run-messages.ts): at the bottom of the chat,
 * faded and labeled, until the agent has them; then where they came in, among the agent's work,
 * as the person's own message.
 */

type AttachmentLike = Parameters<typeof LineAttachments>[0]["attachments"][number];

/** The label's chip: "Sent while working", "Queued", or for a held message "Starts the next run". */
function DeliveryChip({ message }: { message: Message }) {
  const steering = !!message.runId && message.delivery?.mode === "steer";
  return (
    <span className="flex h-4.5 shrink-0 items-center gap-1 text-xs text-muted-foreground" data-delivery={message.runId ? (message.delivery?.mode ?? "follow_up") : "held"}>
      <HugeiconsIcon icon={steering ? ArrowTurnDownIcon : Clock01Icon} strokeWidth={2} aria-hidden className="size-3" />
      {waitingLabel(message)}
    </span>
  );
}

/**
 * A message the agent doesn't have yet. Its sender may take it back (×) until it does; in a
 * shared chat it shows who sent it, as every person's message does there.
 */
export function WaitingMessage({
  message,
  shared,
  canRemove,
  removing,
  onRemove,
  onOpen,
}: {
  message: Message;
  shared: boolean;
  canRemove: boolean;
  removing: boolean;
  onRemove: () => void;
  onOpen: (nodeId: string) => void;
}) {
  const remove = canRemove ? (
    <Button size="icon-sm" variant="ghost" aria-label="Don't send it" disabled={removing} onClick={onRemove}>
      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
    </Button>
  ) : null;
  if (shared) {
    return (
      <ChatLine mark={<PersonMark name={message.author.name} />} className="[&>div]:gap-1">
        <div className="flex h-4.5 min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold text-foreground">{message.author.name}</span>
          <DeliveryChip message={message} />
          {remove}
        </div>
        <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">{message.content}</p>
        {message.attachments.length > 0 ? <LineAttachments chatId={message.chatId} attachments={message.attachments as AttachmentLike[]} onOpen={onOpen} /> : null}
      </ChatLine>
    );
  }
  return (
    <div className="flex flex-col items-end gap-1.5" data-waiting-message={message.id}>
      <div className="max-w-[440px] rounded-xl border border-dashed border-border-focus/60 bg-muted/50 px-3 py-2 text-sm leading-5 break-words whitespace-pre-wrap text-muted-foreground">
        {message.content}
      </div>
      <div className="flex items-center gap-1.5">
        <DeliveryChip message={message} />
        {remove}
      </div>
    </div>
  );
}

/**
 * A message the agent got while it worked, in place among its work: the person's own message, as
 * the chat shows it elsewhere. `message` when the chat has it loaded (for its files), else the
 * event's text.
 */
export function SentInRun({
  block,
  message,
  shared,
  onOpen,
}: {
  block: Pick<RunMessageBlock, "text" | "author">;
  message: Message | null;
  shared: boolean;
  onOpen: (nodeId: string) => void;
}) {
  const text = message?.content ?? block.text;
  const name = message?.author.name ?? block.author?.name ?? "";
  const attachments = (message?.attachments ?? []) as AttachmentLike[];
  if (shared) {
    return (
      <ChatLine mark={<PersonMark name={name} />}>
        <LineHeader name={name} at={message?.createdAt ?? null} />
        <p className="text-sm break-words whitespace-pre-wrap text-foreground">{text}</p>
        {message && attachments.length > 0 ? <LineAttachments chatId={message.chatId} attachments={attachments} onOpen={onOpen} /> : null}
      </ChatLine>
    );
  }
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="max-w-[440px] rounded-xl border border-border bg-muted px-3 py-2 text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{text}</div>
      {message && attachments.length > 0 ? (
        <div className="flex max-w-[440px] justify-end">
          <LineAttachments chatId={message.chatId} attachments={attachments} onOpen={onOpen} />
        </div>
      ) : null}
    </div>
  );
}

/** In an agent's session: a person's message where it came in among the agent's steps. */
export function SentMessageNote({ block }: { block: RunMessageBlock }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border bg-muted px-2.5 py-1.5" data-sent-message={block.delivery}>
      <span className="flex min-w-0 items-center gap-1.5 text-xs">
        <HugeiconsIcon icon={Message01Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium text-foreground">{block.author?.name || "Someone"}</span>
      </span>
      <Markdown text={block.text} className="gap-1.5 text-xs leading-4 [overflow-wrap:anywhere] [&_p]:whitespace-pre-line" />
    </div>
  );
}
