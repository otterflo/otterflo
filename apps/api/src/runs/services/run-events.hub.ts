import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { RedisService } from '../../redis/services/redis.service.js';
import { RUN_EVENTS_LIVE_CHANNEL, type StoredRunEvent } from '../lib/run-events.js';

export type RunEventListener = (event: StoredRunEvent) => void;

/**
 * Live run events on this API instance. Whichever instance stores an event publishes it on a
 * Redis channel; every instance hears it here and hands it to its own server-sent event streams.
 * Pub/sub can drop messages while a connection is down, so streams also check the table for gaps.
 */
@Injectable()
export class RunEventsHub implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RunEventsHub.name);
  private readonly listeners = new Map<string, Set<RunEventListener>>();
  private subscriber: Redis | null = null;

  constructor(private readonly redis: RedisService) {}

  async onApplicationBootstrap(): Promise<void> {
    this.subscriber = this.redis.client.duplicate({ maxRetriesPerRequest: null });
    this.subscriber.on('error', () => undefined);
    this.subscriber.on('message', (_channel: string, message: string) => this.dispatch(message));
    await this.subscriber.subscribe(RUN_EVENTS_LIVE_CHANNEL).catch((error) => {
      // ioredis resubscribes on reconnect; streams fall back to polling the table meanwhile.
      this.logger.warn(`Could not subscribe to live run events yet: ${String(error)}`);
    });
  }

  beforeApplicationShutdown(): void {
    this.subscriber?.disconnect();
  }

  /** Calls `listener` with each new event of the run until the returned function is called. */
  subscribe(runId: string, listener: RunEventListener): () => void {
    let set = this.listeners.get(runId);
    if (!set) this.listeners.set(runId, (set = new Set()));
    set.add(listener);
    return () => {
      set.delete(listener);
      if (!set.size) this.listeners.delete(runId);
    };
  }

  /** Tells every instance about a stored event. */
  async publish(event: StoredRunEvent): Promise<void> {
    await this.redis.client.publish(RUN_EVENTS_LIVE_CHANNEL, JSON.stringify(event)).catch((error) => {
      this.logger.warn(`Could not publish a live run event: ${String(error)}`);
    });
  }

  private dispatch(message: string): void {
    let event: StoredRunEvent;
    try {
      event = JSON.parse(message) as StoredRunEvent;
    } catch {
      return;
    }
    for (const listener of this.listeners.get(event.runId) ?? []) {
      try {
        listener(event);
      } catch (error) {
        this.logger.warn(`A live run event listener failed: ${String(error)}`);
      }
    }
  }
}
