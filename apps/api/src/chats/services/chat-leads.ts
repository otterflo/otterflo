import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';

/** A standing lead's chat, as the chat list says it (contracts/agent-swarms.md, "A lead that stays"). */
export interface ChatLead {
  /** Its plan file's path, once its lead wrote it; null before. */
  plan: string | null;
  /** The agents its runs started: going now, and in all. */
  going: number;
  total: number;
  /** Cards waiting for the caller: its runs' and its agents'. */
  needsYou: number;
}

/** Reads the standing leads among some chats, for one caller. */
export type ChatLeadsReader = (actor: Actor, workspaceId: string, chatIds: string[]) => Promise<Map<string, ChatLead>>;

/**
 * Which chats are standing leads, for the chat list (contracts/agent-swarms.md, "A lead that stays"),
 * without the chats module depending on the swarms module, which sets the reader. Without it, no
 * chat is one.
 */
@Injectable()
export class ChatLeads {
  private reader: ChatLeadsReader | null = null;

  set(reader: ChatLeadsReader): void {
    this.reader = reader;
  }

  async of(actor: Actor, workspaceId: string, chatIds: string[]): Promise<Map<string, ChatLead>> {
    return this.reader && chatIds.length ? this.reader(actor, workspaceId, chatIds) : new Map();
  }
}
