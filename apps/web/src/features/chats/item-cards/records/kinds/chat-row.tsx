import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import type { Chat, Message } from "@/lib/api/types";
import { chatHistory, chatMembersQuery, chatQuery, messagePagesQuery } from "../../../api";
import { ONCE, useItems, useOpening } from "../../item-resolve";
import { chatFacts } from "../../item-views";
import { peopleLabel, whenLabel } from "../record-facts";
import { RecordInset, RecordPanel } from "../record-panel";
import { RecordPerson, RecordRow, RecordRowLocked, RecordRowSkeleton } from "../record-row";
import { isForbidden, type RecordKindProps } from "./common";

/*
 * A chat's row: its title, how many people are in it, two of them, when it last moved. Open: the
 * agent's note, the chat's last message (who and what), Open chat.
 */

const ICON = <ColorIcon name="chats" />;

/** A message as one plain line: Markdown's marks and links' addresses left out. */
export function plainLine(text: string, max = 220): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`|~~|^#+\s|^>\s?)/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
}

export function ChatRecord({ chatId, rowId, note, fallback }: RecordKindProps & { chatId: string }) {
  const items = useItems();
  const opening = useOpening();
  const chat = useQuery({ ...chatQuery(chatId), ...ONCE });
  const members = useQuery({ ...chatMembersQuery(chatId), ...ONCE, enabled: Boolean(chat.data) });
  if (chat.isPending) return <RecordRowSkeleton />;
  if (!chat.data || chat.data.workspaceId !== items.workspaceId) return isForbidden(chat.error) ? <RecordRowLocked /> : <>{fallback}</>;
  const people = members.data ? [members.data.creator, ...members.data.members.filter((member) => member.userId !== members.data!.creator.userId)] : [];
  const facts = chatFacts(chat.data, items.now);
  const go = opening({ kind: "chat", chat: chat.data });
  const when = whenLabel(chat.data.updatedAt, items.now);
  return (
    <RecordRow
      id={rowId}
      kind="chat"
      href={go.href}
      onGo={go.onOpen}
      icon={ICON}
      title={facts.title}
      suffix={peopleLabel(people.length)}
      lane={
        people.length > 1 ? (
          <span className="flex items-center [&>*+*]:-ml-[5px] [&>*]:ring-2 [&>*]:ring-(--row)">
            {people.slice(0, 2).map((person) => (
              <RecordPerson key={person.userId} person={{ type: "user", id: person.userId, name: person.name }} />
            ))}
          </span>
        ) : null
      }
      trailing={when ? { text: when } : null}
      tooltip={[facts.title, ...facts.meta].join(" · ")}
    >
      <ChatPanel chat={chat.data} note={note} go={go} />
    </RecordRow>
  );
}

/** The newest message a person or an agent wrote that the reader can see. */
const lastMessage = (messages: readonly Message[]) => [...messages].reverse().find((message) => !message.hidden && message.content.trim());

function ChatPanel({ chat, note, go }: { chat: Chat; note?: ReactNode; go: { href: string; onOpen: () => void } }) {
  // The chat's newest page of messages, as the chat itself reads it.
  const pages = useInfiniteQuery({ ...messagePagesQuery(chat.id), ...ONCE });
  const last = pages.data ? lastMessage(chatHistory(pages.data)) : undefined;
  return (
    <RecordPanel note={note} primary={{ label: "Open chat", ...go }}>
      {last ? (
        <RecordInset>
          <div className="flex items-start gap-2.5 px-3 py-2.5">
            <RecordPerson person={{ type: last.author.agent ? "agent" : "user", id: last.author.agent?.id ?? last.author.userId ?? last.id, name: last.author.agent?.name ?? last.author.name }} />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[12px] leading-4 text-muted-foreground">
                <span className="font-medium text-foreground">{last.author.agent?.name ?? last.author.name}</span> · last message
              </span>
              <span dir="auto" className="line-clamp-2 text-left text-sm wrap-anywhere text-foreground">
                {plainLine(last.content)}
              </span>
            </span>
          </div>
        </RecordInset>
      ) : null}
    </RecordPanel>
  );
}
