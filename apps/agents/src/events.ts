import type { Redis } from 'ioredis';
import { RUN_EVENTS_STREAM, type RunEvent } from './protocol.js';

/** Streamed text is sent at most this often, so a reply is tens of events, not thousands. */
const DELTA_FLUSH_MS = 120;
const DELTA_MAX_CHARS = 2_000;
const MAX_STREAM_LENGTH = 100_000;

/** Where a run's events go. Tests can collect them instead. */
export interface EventWriter {
  write(runId: string, type: string, data: unknown): Promise<void>;
}

export function redisEventWriter(redis: Redis): EventWriter {
  return {
    async write(runId, type, data) {
      await redis.xadd(RUN_EVENTS_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
    },
  };
}

/**
 * A run's events, in order. The API numbers them as it stores them, so the order they are
 * written in is the order clients see. Text deltas are joined into larger pieces.
 */
export class EventSink {
  private chain: Promise<void> = Promise.resolve();
  private text = '';
  private timer: NodeJS.Timeout | null = null;
  private failure: unknown = null;

  constructor(
    private readonly writer: EventWriter,
    private readonly runId: string,
  ) {}

  /** Streamed assistant text. */
  delta(text: string): void {
    if (!text) return;
    this.text += text;
    if (this.text.length >= DELTA_MAX_CHARS) this.flushText();
    else this.timer ??= setTimeout(() => this.flushText(), DELTA_FLUSH_MS);
  }

  /** Sends an event after any text waiting to go out. */
  send<T extends RunEvent['type']>(type: T, data: Extract<RunEvent, { type: T }>['data']): Promise<void> {
    this.flushText();
    return this.enqueue(type, data);
  }

  /** Waits until everything so far is written. Throws if a write failed. */
  async flush(): Promise<void> {
    this.flushText();
    await this.chain;
    if (this.failure) throw this.failure;
  }

  private flushText(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.text) return;
    const text = this.text;
    this.text = '';
    void this.enqueue('message.delta', { text });
  }

  private enqueue(type: string, data: unknown): Promise<void> {
    this.chain = this.chain.then(
      () => this.writer.write(this.runId, type, data),
    ).catch((error) => {
      this.failure ??= error;
    });
    return this.chain;
  }
}
