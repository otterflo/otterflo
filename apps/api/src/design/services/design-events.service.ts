import { randomBytes } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { RedisService } from '../../redis/services/redis.service.js';
import { type DesignEvent, designChannel, parseEvent, recentKey, REPLAY_MAX, REPLAY_MS, replayable } from '../lib/design-events.js';

type Listener = (event: DesignEvent, raw: string) => void;

/**
 * A design's events across API instances (contracts/design.md, "Agent activity"). `publish` puts
 * an event on the design's Redis channel and keeps it for the replay; every instance hears the
 * channels its open streams need, and hands each message to them. Messages others publish on the
 * channel themselves (comments) are relayed too, but only events published here are replayed.
 */
@Injectable()
export class DesignEventsService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(DesignEventsService.name);
  private readonly listeners = new Map<string, Set<Listener>>();
  private subscriber: Redis | null = null;

  constructor(private readonly redis: RedisService) {}

  onApplicationBootstrap(): void {
    this.subscriber = this.redis.client.duplicate({ maxRetriesPerRequest: null });
    this.subscriber.on('error', () => undefined);
    this.subscriber.on('message', (channel: string, message: string) => this.dispatch(channel, message));
  }

  beforeApplicationShutdown(): void {
    this.subscriber?.disconnect();
  }

  /** Publishes an event on the design's channel (with `at` and an `id`) and keeps it for the replay. Never throws. */
  async publish(workspaceId: string, nodeId: string, event: DesignEvent): Promise<void> {
    const stamped = { id: randomBytes(9).toString('base64url'), at: new Date().toISOString(), ...event };
    const message = JSON.stringify(stamped);
    const key = recentKey(workspaceId, nodeId);
    try {
      await this.redis.client
        .multi()
        .publish(designChannel(workspaceId, nodeId), message)
        .lpush(key, message)
        .ltrim(key, 0, REPLAY_MAX - 1)
        .pexpire(key, REPLAY_MS)
        .exec();
    } catch (error) {
      this.logger.warn(`Could not publish a design event: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The events to replay to a new stream: the last 2 minutes, at most 20, oldest first. */
  async recent(workspaceId: string, nodeId: string): Promise<Array<{ event: DesignEvent; raw: string }>> {
    const stored = await this.redis.client.lrange(recentKey(workspaceId, nodeId), 0, REPLAY_MAX - 1);
    return replayable(stored).map((event) => ({ event, raw: JSON.stringify(event) }));
  }

  /** Calls `listener` with each event on the design's channel until the returned function is called. */
  subscribe(workspaceId: string, nodeId: string, listener: Listener): () => void {
    const channel = designChannel(workspaceId, nodeId);
    let set = this.listeners.get(channel);
    if (!set) {
      this.listeners.set(channel, (set = new Set()));
      void this.subscriber?.subscribe(channel).catch((error) => this.logger.warn(`Could not listen to ${channel}: ${String(error)}`));
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (!set.size && this.listeners.get(channel) === set) {
        this.listeners.delete(channel);
        void this.subscriber?.unsubscribe(channel).catch(() => undefined);
      }
    };
  }

  private dispatch(channel: string, message: string): void {
    const event = parseEvent(message);
    if (!event) return;
    for (const listener of this.listeners.get(channel) ?? []) {
      try {
        listener(event, message);
      } catch (error) {
        this.logger.warn(`A design event listener failed: ${String(error)}`);
      }
    }
  }
}
