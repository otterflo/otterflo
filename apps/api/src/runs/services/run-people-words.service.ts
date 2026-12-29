import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { ChatMessage } from '../../chats/entities/chat-message.entity.js';
import type { Run } from '../entities/run.entity.js';
import { BUILT_IN_HARNESS } from '../lib/posts.js';
import type { RunAbouts } from './run-abouts.service.js';

/** Of what people in a chat wrote to each other, an agent hears the newest this many at once. */
export const PEOPLE_WORDS = 20;
const LEFT_OUT = 'Attached from this chat: earlier messages to the others in it are left out here.';

/** The run an agent had before this one in the session they share, which remembers it: none when it starts one. */
const RUN_BEFORE = `(SELECT p."id" FROM "runs" p JOIN "runs" n ON n."id" = :runId AND p."session_id" = n."session_id"
  WHERE p."id" <> n."id" AND p."agent"->>'id' = n."agent"->>'id' AND p."started_at" IS NOT NULL AND p."created_at" < n."created_at"
  ORDER BY p."created_at" DESC LIMIT 1)`;

/**
 * When a run last heard from its chat, but for the message in hand: the newest of the message it
 * started with (and those that started it with it), those it got while it worked, by when they were
 * sent, and those that woke it. What people wrote before each came with it.
 */
const lastHeard = (runId: string) => `(SELECT max(COALESCE((h."sent_with"->>'at')::timestamptz, h."created_at"))
  FROM "runs" r JOIN "chat_messages" h ON h."chat_id" = r."chat_id" AND h."role" = 'user'
    AND (h."id" = r."message_id" OR (h."run_id" = r."id" AND (h."delivery_state" = 'delivered' OR (h."delivery_state" IS NULL AND h."sent_with" IS NULL))))
  WHERE r."id" = ${runId} AND h."id" <> :messageId)`;

/**
 * What people in a chat wrote to each other with no agent answering (`answer: false`), for the agent
 * someone asks next (contracts/agent-runs.md, "Messages for people only"): the message it gets
 * brings along what was written since it last heard from the chat, so "do what Casey said" has its
 * words. Nothing for a chat without such messages.
 */
@Injectable()
export class RunPeopleWordsService {
  constructor(@InjectRepository(ChatMessage) private readonly messages: Repository<ChatMessage>) {}

  /** For a run's instruction. The built-in agent has them in the chat so far (`history`), which it alone reads. */
  async forStart(run: Run, abouts: RunAbouts): Promise<string[]> {
    if (run.kind !== 'chat' || !run.chatId || !run.messageId || run.agent.harness === BUILT_IN_HARNESS) return [];
    return this.since(lastHeard(RUN_BEFORE), run, run.messageId, abouts);
  }

  /** For a person's message to a run at work, or one that wakes it: any agent's, whose start is long past. */
  async forMessage(run: Run, message: ChatMessage, abouts: RunAbouts): Promise<string[]> {
    return this.since(lastHeard(':runId'), run, message.id, abouts);
  }

  private async since(heard: string, run: Run, messageId: string, abouts: RunAbouts): Promise<string[]> {
    const newest = await this.messages
      .createQueryBuilder('m')
      .where(`m."chat_id" = :chatId AND m."for_people" AND m."created_at" < (SELECT s."created_at" FROM "chat_messages" s WHERE s."id" = :messageId)`)
      .andWhere(`m."created_at" > COALESCE(${heard}, '-infinity')`)
      .setParameters({ chatId: run.chatId, runId: run.id, messageId })
      .orderBy('m.createdAt', 'DESC')
      .addOrderBy('m.id', 'DESC')
      .limit(PEOPLE_WORDS + 1)
      .getMany();
    if (!newest.length) return [];
    return [...(newest.length > PEOPLE_WORDS ? [LEFT_OUT] : []), ...(await abouts.said(newest.slice(0, PEOPLE_WORDS)))];
  }
}
