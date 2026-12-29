import { createContext, useContext, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DayLine } from "@otterflo/ui/components/day-line";
import { Face } from "@otterflo/ui/components/face";
import { UserMessage } from "@otterflo/ui/components/first-light";
import { ArrowUp01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Message } from "@/lib/api/types";
import { AboutMark } from "./about-mark";
import { clockTime, firstName } from "./format";
import { MentionText } from "./mention-text";
import { MessageFiles } from "./message-files";

/*
 * What people wrote in a chat. The reader's own words are a gray bubble at the right, in every chat.
 * Anyone else's stand at the left without one, beside their face, with their name and the time, so
 * several people can follow who said what.
 */

/** Everyone a message here can name: "@Riley" is in the link color where it was written. */
export const ChatNames = createContext<readonly { name: string }[]>([]);

/** Whether the reader wrote it. One whose author is gone is nobody's, and a routine's isn't its owner's. */
export function isOwnMessage(message: { author: { userId: string | null; agent?: { id: string } | null } }, viewerId: string): boolean {
  return message.author.userId === viewerId && !message.author.agent;
}

/** A face, and what they said beside it. */
export function ChatLine({ mark, children, className }: { mark: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 gap-2.5", className)}>
      <span className="flex w-7 shrink-0 justify-start">{mark}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">{children}</div>
    </div>
  );
}

/** "Alex Morgan 9:12 AM", with anything else between. Which day it was stands on the line over it. */
export function LineHeader({ name, at, children }: { name: string; at?: string | null; children?: ReactNode }) {
  return (
    <div className="flex h-5 min-w-0 items-center gap-2 text-sm">
      <span dir="auto" className="truncate font-medium text-foreground">
        {name || "Someone"}
      </span>
      {children}
      {at ? (
        <time dateTime={at} className="shrink-0 text-[12px] leading-5 text-muted-foreground">
          {clockTime(at)}
        </time>
      ) : null}
    </div>
  );
}

/** What someone wrote, as they wrote it, each line in its own direction. */
export function Words({ text, className }: { text: string; className?: string }) {
  const names = useContext(ChatNames);
  return (
    <p className={cn("text-[15px] leading-6 wrap-anywhere whitespace-pre-wrap [unicode-bidi:plaintext]", className)}>
      <MentionText text={text} names={names} />
    </p>
  );
}

/** The reader's own words. Their time is in the tooltip. */
export function OwnBubble({ text, at, className }: { text: string; at?: string | null; className?: string }) {
  const names = useContext(ChatNames);
  const time = clockTime(at);
  return (
    <UserMessage title={time || undefined} aria-label={time ? `Your message, ${time}` : "Your message"} className={className}>
      <MentionText text={text} names={names} />
    </UserMessage>
  );
}

/** A person's message: what it was about, their words, then the files on it. `children`: what the reader can do about their own. */
export function PersonMessage({ message, mine, onOpen, children }: { message: Message; mine: boolean; onOpen: (nodeId: string) => void; children?: ReactNode }) {
  const words = message.content.trim() ? message.content : "";
  if (mine) {
    return (
      <div className="group/said flex min-w-0 flex-col items-end gap-1.5">
        <AboutMark about={message.about} chatId={message.chatId} />
        {words ? <OwnBubble text={words} at={message.createdAt} /> : null}
        <MessageFiles message={message} align="end" onOpen={onOpen} />
        {children}
      </div>
    );
  }
  return (
    <ChatLine mark={<Face name={message.author.name} aria-hidden />}>
      <LineHeader name={message.author.name} at={message.createdAt} />
      <AboutMark about={message.about} chatId={message.chatId} className="py-0.5" />
      {words ? <Words text={words} /> : null}
      <MessageFiles message={message} onOpen={onOpen} className="pt-1.5" />
    </ChatLine>
  );
}

/** "Dana started this chat · Friday", over the first message once the whole history is loaded. */
export function StartOfHistory({ creatorName, viewerIsCreator, day }: { creatorName: string; viewerIsCreator: boolean; day: string }) {
  return (
    <DayLine>
      {viewerIsCreator ? "You" : firstName(creatorName) || "Someone"} started this chat{day ? ` · ${day === "Today" ? "today" : day}` : ""}
    </DayLine>
  );
}

/** Older messages, a page at a time. */
export function LoadEarlier({ loading, onLoad }: { loading: boolean; onLoad: () => void }) {
  return (
    <DayLine data-load-earlier="">
      {/* One button all along, so the keyboard stays on it from page to page. */}
      <Button variant="ghost" size="sm" loading={loading} onClick={onLoad}>
        <HugeiconsIcon icon={ArrowUp01Icon} strokeWidth={2} data-icon="inline-start" />
        {loading ? "Loading earlier messages" : "Load earlier"}
      </Button>
    </DayLine>
  );
}
