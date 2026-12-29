import type { About } from "./about";
import { here } from "./app";
import { boxOf, columnBox } from "./box";
import { column } from "./column";
import { showChat } from "./moves";
import { NEW_CHAT } from "./place";

/*
 * Asking from a page: a small box at the thing pointed at, an empty page's line. The words go to the
 * chat beside the page, as if typed there: the same agent, model and mode, to the agent at work like
 * ↵, and what stops them says so there.
 */

export interface AskHere {
  text: string;
  /** What it is about: only its kind, id and parts go out. */
  about?: About;
  /** Files to attach, by id. */
  attachments?: string[];
  /** The folder a new chat works in: a team's root or a project's folder, by its node id. */
  focusId?: string;
  /** The thing's own chat, asked when none is on screen or the one there can only be read. */
  chatId?: string | null;
  /** Starts a new chat, also when one is on screen. */
  fresh?: boolean;
}

/** The chat a question goes to first; the one on screen when it can be written in. */
export function chatToAsk({ chat, readOnly }: { chat: string | null; readOnly: boolean }, { chatId, fresh }: Pick<AskHere, "chatId" | "fresh">): string {
  if (fresh) return NEW_CHAT;
  if (chat && !readOnly) return chat;
  return chatId ?? NEW_CHAT;
}

/** Sends it, and answers with the chat it went to. Rejects when it couldn't go: the asker keeps the words. */
export async function askHere(message: AskHere): Promise<{ chatId: string }> {
  const now = here();
  if (!now) throw new Error("No chat can open here.");
  column.giveBack();
  const onScreen = columnBox.get();
  const chat = now.place.chat;
  let target = chatToAsk({ chat, readOnly: Boolean(chat && onScreen?.chat === chat && onScreen.readOnly) }, message);
  // A new one that came by itself may be in the address without being drawn: an empty page keeps it away (./use-chat-beside.ts).
  if (target !== chat || target === NEW_CHAT) showChat(target, { focus: false });
  let box = await boxOf(target);
  if (box.readOnly) {
    // The thing's own chat belongs to someone who only let them read it.
    target = NEW_CHAT;
    showChat(target, { focus: false });
    box = await boxOf(target);
  }
  const { about, focusId } = message;
  return box.send({
    content: message.text,
    attachments: message.attachments ?? [],
    ...(about ? { about: { kind: about.kind, id: about.id, ...(about.parts?.length ? { parts: about.parts } : {}) } } : {}),
    ...(target === NEW_CHAT && focusId ? { focusId } : {}),
  });
}

/** Asks the chat beside the page, from anywhere on it. */
export const useAskHere = (): ((message: AskHere) => Promise<{ chatId: string }>) => askHere;
