import { Injectable } from '@nestjs/common';
import { conflict } from '../../common/lib/errors.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { RUN_EVENTS_STREAM } from '../lib/run-events.js';
import { eventFingerprint, type RemoteEvent } from '../lib/remote-events.js';

/** A run's event numbers from its remote runner: number → fingerprint, and `last`. */
const seqsKey = (runId: string) => `otterflo:runner-event-seqs:${runId}`;
/** Longer than any run lasts (24 hours plus its time budget): a lease stops with the run anyway. */
const SEQS_TTL_SECONDS = 8 * 24 * 3600;
const MAX_STREAM_LENGTH = 100_000;

/**
 * Checks every number first, then appends the new events to the run's stream and records their
 * numbers, in one step, so no event is stored twice and a refused batch appends nothing.
 * KEYS: the run's numbers, the run-events stream. ARGV: run id, TTL, stream length, then
 * (seq, fingerprint, type, data) for each event.
 */
const APPEND = `
local last = tonumber(redis.call('HGET', KEYS[1], 'last') or '0')
local n = (#ARGV - 3) / 4
for i = 0, n - 1 do
  local seq = ARGV[4 + i * 4]
  local known = redis.call('HGET', KEYS[1], seq)
  if known then
    if known ~= ARGV[5 + i * 4] then return {'conflict', seq, tostring(last)} end
  elseif tonumber(seq) <= last then
    return {'conflict', seq, tostring(last)}
  end
end
local appended = 0
for i = 0, n - 1 do
  local seq = ARGV[4 + i * 4]
  if not redis.call('HGET', KEYS[1], seq) then
    redis.call('XADD', KEYS[2], 'MAXLEN', '~', ARGV[3], '*', 'runId', ARGV[1], 'type', ARGV[6 + i * 4], 'data', ARGV[7 + i * 4])
    redis.call('HSET', KEYS[1], seq, ARGV[5 + i * 4])
    if tonumber(seq) > last then last = tonumber(seq) end
    appended = appended + 1
  end
end
redis.call('HSET', KEYS[1], 'last', last)
redis.call('EXPIRE', KEYS[1], ARGV[2])
return {'ok', tostring(appended), tostring(last)}
`;

export interface AppendedEvents {
  /** Events stored now. */
  accepted: number;
  /** Events this run had already, by number and content: taken and ignored. */
  duplicates: number;
  /** The highest number the run has. */
  lastSeq: number;
}

/**
 * A remote runner's events, appended to the run's stream once each by their number in the run
 * (contracts/remote-runners.md, "Events"): the same number with the same event is taken and
 * ignored; a number the run has with another event, or a new number at or below its last, is
 * refused (`409`, with `reason: "seq"` and `lastSeq`), and nothing of the batch is appended.
 */
@Injectable()
export class RemoteRunEventsService {
  constructor(private readonly redis: RedisService) {}

  /** `events` checked by parseRemoteEvents; `stored(event)` is the data to store, cleaned for a remote runner. */
  async append(runId: string, events: RemoteEvent[], stored: (event: RemoteEvent) => Record<string, unknown>): Promise<AppendedEvents> {
    const args: Array<string | number> = [runId, SEQS_TTL_SECONDS, MAX_STREAM_LENGTH];
    for (const event of events) args.push(event.seq, eventFingerprint(event), event.type, JSON.stringify(stored(event)));
    const [outcome, seq, last] = (await this.redis.client.eval(APPEND, 2, seqsKey(runId), RUN_EVENTS_STREAM, ...args)) as [string, string, string];
    if (outcome === 'conflict') {
      throw conflict(`This run has event ${seq} already, or events past it (its last is ${last}). Number new events after ${last}.`, {
        reason: 'seq',
        seq: Number(seq),
        lastSeq: Number(last),
      });
    }
    const accepted = Number(seq);
    return { accepted, duplicates: events.length - accepted, lastSeq: Number(last) };
  }
}
