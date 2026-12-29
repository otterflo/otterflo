import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { RedisService } from '../../redis/services/redis.service.js';
import { EVENT_SEQ_TTL_SECONDS, eventSeqKey, ME_EVENTS_CHANNEL } from '../lib/notify.js';

/**
 * The events of `GET /v1/me/events` (contracts/agents-anywhere.md, "Keeping them current"), and
 * `github.branch.updated` when a conversation's branch, its pull request or its watch changes
 * (contracts/github.md, "REST for repo work"). `github.changes.updated`: a turn's changes, an undo
 * or a push (contracts/git-changes.md, "Events"); `github.pull.updated`: parts of a pull request's
 * page (contracts/pull-request-review.md, "Events and caching"); `github.account.updated`: the
 * person's own GitHub sign-in (contracts/github-accounts.md, "Events"). `chat.messages.updated`:
 * someone wrote in a chat they share (ChatEventsService).
 */
export type MeEventType =
  | 'agent-files'
  | 'agent-connections'
  | 'approval'
  | 'github.branch.updated'
  | 'github.changes.updated'
  | 'github.pull.updated'
  | 'github.account.updated'
  | 'chat.messages.updated';

/** One event for one person, with its number in that person's sequence; null when it has none (`tell`). */
export interface MeEvent {
  id: number | null;
  type: MeEventType;
  data: Record<string, unknown>;
}

export type MeEventListener = (event: MeEvent) => void;

interface Published {
  type: MeEventType;
  /** Numbered: each person's own number and data (`publish`). */
  to?: Array<{ userId: string; id: number; data: Record<string, unknown> }>;
  /** Without numbers: the same for everyone here (`tell`). An API that doesn't know it reads `to` alone. */
  people?: string[];
  data?: Record<string, unknown>;
}

/**
 * Events for people's devices (the desktop app): whichever instance has one numbers it in each
 * person's sequence (Redis) and publishes it once on `otterflo:agent-files`; every instance hands
 * it to the streams its people have open (`GET /v1/me/events`). Pub/sub drops what comes while a
 * stream is away, so a reconnect whose Last-Event-ID isn't the person's last number is told to
 * rebuild (AgentFilesNotifier.missed). Streams 1 and 2 publish `agent-connections` and `approval`
 * here too.
 */
@Injectable()
export class MeEventsHub implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(MeEventsHub.name);
  private readonly listeners = new Map<string, Set<MeEventListener>>();
  /** How to end each open stream, so the server can stop. */
  private readonly closers = new Set<() => void>();
  private subscriber: Redis | null = null;

  constructor(private readonly redis: RedisService) {}

  async onApplicationBootstrap(): Promise<void> {
    this.subscriber = this.redis.client.duplicate({ maxRetriesPerRequest: null });
    this.subscriber.on('error', () => undefined);
    this.subscriber.on('message', (_channel: string, message: string) => this.dispatch(message));
    await this.subscriber.subscribe(ME_EVENTS_CHANNEL).catch((error) => {
      // ioredis subscribes again when it reconnects; reconnecting streams are told to rebuild.
      this.logger.warn(`Could not subscribe to people's events yet: ${String(error)}`);
    });
  }

  beforeApplicationShutdown(): void {
    // Streams never end on their own: the app reconnects to another instance.
    for (const close of [...this.closers]) close();
    this.subscriber?.disconnect();
  }

  /** Calls `listener` with each new event for the person until the returned function is called, and `close` if the server stops first. */
  subscribe(userId: string, listener: MeEventListener, close?: () => void): () => void {
    const key = userId.toLowerCase();
    let set = this.listeners.get(key);
    if (!set) this.listeners.set(key, (set = new Set()));
    set.add(listener);
    if (close) this.closers.add(close);
    return () => {
      set.delete(listener);
      if (!set.size) this.listeners.delete(key);
      if (close) this.closers.delete(close);
    };
  }

  /** Streams open for the person on this instance. */
  streamsOf(userId: string): number {
    return this.listeners.get(userId.toLowerCase())?.size ?? 0;
  }

  /** The person's last event number: 0 before their first. */
  async lastId(userId: string): Promise<number> {
    return Number((await this.redis.client.get(eventSeqKey(userId))) ?? 0);
  }

  /** Numbers one event for each person and tells every instance. Never throws: a lost event costs a rebuild later. */
  async publish(type: MeEventType, deliveries: ReadonlyArray<{ userId: string; data: Record<string, unknown> }>): Promise<void> {
    if (!deliveries.length) return;
    try {
      const pipeline = this.redis.client.pipeline();
      for (const { userId } of deliveries) pipeline.incr(eventSeqKey(userId)).expire(eventSeqKey(userId), EVENT_SEQ_TTL_SECONDS);
      const replies = (await pipeline.exec()) ?? [];
      const to = deliveries.map(({ userId, data }, i) => ({ userId, id: Number(replies[i * 2]?.[1] ?? 0), data }));
      const message: Published = { type, to };
      await this.redis.client.publish(ME_EVENTS_CHANNEL, JSON.stringify(message));
    } catch (error) {
      this.logger.warn(`Could not publish ${type} events: ${String(error)}`);
    }
  }

  /**
   * Tells people's open streams something they read again anyway when a stream comes back: without
   * a number, so it never makes a reconnect look behind, which costs a Mac a rebuild of its files.
   * Never throws.
   */
  async tell(type: MeEventType, people: readonly string[], data: Record<string, unknown>): Promise<void> {
    if (!people.length) return;
    try {
      const message: Published = { type, people: [...people], data };
      await this.redis.client.publish(ME_EVENTS_CHANNEL, JSON.stringify(message));
    } catch (error) {
      this.logger.warn(`Could not publish ${type} events: ${String(error)}`);
    }
  }

  private dispatch(message: string): void {
    let published: Published | null;
    try {
      published = JSON.parse(message) as Published | null;
    } catch {
      return;
    }
    if (!published) return;
    const { type, to, people, data = {} } = published;
    if (Array.isArray(to)) for (const one of to) this.hand(one.userId, { id: one.id, type, data: one.data });
    else if (Array.isArray(people)) for (const userId of people) this.hand(userId, { id: null, type, data });
  }

  /** One event, to the streams a person has open on this instance. */
  private hand(userId: string, event: MeEvent): void {
    for (const listener of this.listeners.get(String(userId).toLowerCase()) ?? []) {
      try {
        listener(event);
      } catch (error) {
        this.logger.warn(`A listener for people's events failed: ${String(error)}`);
      }
    }
  }
}
