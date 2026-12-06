import { Injectable, Logger } from '@nestjs/common';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { AnswerSource } from './answer-sources.service.js';

/** How long an answer's words are kept, for follow-ups and Open as chat (contracts/search.md, "What is kept"). */
export const KEEP_SECONDS = 24 * 60 * 60;
/** A follow-up reads at most this many earlier turns of its thread. */
export const MAX_THREAD = 6;

const key = (answerId: string) => `otterflo:search-answer:${answerId}`;

/** A finished answer's words: its question, its text and its sources. */
export interface KeptAnswer {
  id: string;
  workspaceId: string;
  userId: string;
  parentId: string | null;
  question: string;
  /** The answer, markers for sources that don't exist taken out. */
  text: string;
  model: { provider: string; id: string };
  sources: AnswerSource[];
  createdAt: string;
}

/**
 * Finished answers' words, in Redis for 24 hours only and never in Postgres: what a follow-up
 * reads of its thread, and what Open as chat writes. Only their person reads them.
 */
@Injectable()
export class KeptAnswersService {
  private readonly logger = new Logger(KeptAnswersService.name);

  constructor(private readonly redis: RedisService) {}

  async keep(answer: KeptAnswer): Promise<void> {
    try {
      await this.redis.client.set(key(answer.id), JSON.stringify(answer), 'EX', KEEP_SECONDS);
    } catch (error) {
      // The answer was given; only its follow-ups and Open as chat are lost.
      this.logger.warn(`Search answer ${answer.id} was not kept: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The person's own answer in the workspace, while it is kept; null otherwise. */
  async get(answerId: string, owner: { workspaceId: string; userId: string }): Promise<KeptAnswer | null> {
    if (!isUuid(answerId)) return null;
    const raw = await this.redis.client.get(key(answerId));
    if (!raw) return null;
    let answer: KeptAnswer;
    try {
      answer = JSON.parse(raw) as KeptAnswer;
    } catch {
      return null;
    }
    return answer.workspaceId === owner.workspaceId && answer.userId === owner.userId ? answer : null;
  }

  /** The answer and the earlier turns of its thread that are still kept, oldest first; null when the answer isn't. */
  async thread(answerId: string, owner: { workspaceId: string; userId: string }): Promise<KeptAnswer[] | null> {
    const last = await this.get(answerId, owner);
    if (!last) return null;
    const turns = [last];
    let parent = last.parentId;
    while (parent && turns.length < MAX_THREAD) {
      const earlier = await this.get(parent, owner);
      if (!earlier) break;
      turns.unshift(earlier);
      parent = earlier.parentId;
    }
    return turns;
  }
}
