import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { MeEventsHub } from '../../agent-files/services/me-events.hub.js';
import { KeyedThrottle } from '../../common/lib/keyed-throttle.js';
import { ChatReadersService } from '../../sharing/services/chat-readers.service.js';
import type { Chat } from '../entities/chat.entity.js';

/** At most one event per chat this often: whoever hears it reads the newest messages, however many came. */
const EVERY_MS = 1_000;

/**
 * `chat.messages.updated` on `GET /v1/me/events` (contracts/agents-anywhere.md, "Keeping them
 * current"): `{ workspaceId, chatId }` to the people of a chat that other people are in, whenever a
 * person wrote in it or took a message back. It says to read again and nothing else, so each
 * reads what they may; who is in the chat is looked up as it goes out.
 */
@Injectable()
export class ChatEventsService implements OnModuleDestroy {
  private readonly logger = new Logger(ChatEventsService.name);
  private readonly throttle = new KeyedThrottle<Pick<Chat, 'id' | 'workspaceId'>>((chat) => this.tell(chat), EVERY_MS);

  constructor(
    private readonly readers: ChatReadersService,
    private readonly hub: MeEventsHub,
  ) {}

  /** Call once the change is saved. Never waits and never throws: a lost event costs a refresh. */
  messagesChanged(chat: Pick<Chat, 'id' | 'workspaceId'>): void {
    this.throttle.touch(chat.id, chat);
  }

  async onModuleDestroy(): Promise<void> {
    await this.throttle.flush();
  }

  private async tell({ id, workspaceId }: Pick<Chat, 'id' | 'workspaceId'>): Promise<void> {
    try {
      await this.hub.tell('chat.messages.updated', await this.readers.peopleOf(id), { workspaceId, chatId: id });
    } catch (error) {
      this.logger.warn(`Chat ${id}: its people weren't told of a message: ${String(error)}`);
    }
  }
}
