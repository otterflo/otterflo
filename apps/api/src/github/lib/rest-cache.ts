// What the direct provider keeps of GitHub's REST answers (contracts/github.md, "Reads", "Where
// reads come from"): answers with their ETags, the oldest dropped first past a byte budget, and
// each installation's rate limit as GitHub last reported it. In memory, per API instance.
// Framework-free.

/** A GET answer kept for its key. */
export interface KeptAnswer {
  etag: string | null;
  body: string;
  /** Until when it is used without asking GitHub (ms). */
  freshUntil: number;
}

/** Answers kept this long are used without asking GitHub again. */
export const FRESH_MS = 15_000;
/** Answers about a commit sha don't change: kept this long. */
export const FIXED_MS = 10 * 60_000;
/** At most this much is kept per API instance. */
export const MAX_KEPT_BYTES = 32 * 1024 * 1024;
/** Below this many calls left, reads use what is kept until the limit resets. */
export const RATE_LIMIT_FLOOR = 100;
/** Below this many, nothing is read that nobody waits for: the rest is for what people open. */
export const SPARE_CALLS_FLOOR = 1_000;

/** GET answers by key, the least recently used dropped first past `maxBytes`. */
export class RestCache {
  private readonly entries = new Map<string, KeptAnswer>();
  private bytes = 0;

  constructor(
    private readonly maxBytes = MAX_KEPT_BYTES,
    private readonly now: () => number = Date.now,
  ) {}

  /** The kept answer, fresh or not. */
  get(key: string): KeptAnswer | undefined {
    const found = this.entries.get(key);
    if (found) {
      // Most recently used last.
      this.entries.delete(key);
      this.entries.set(key, found);
    }
    return found;
  }

  fresh(key: string): KeptAnswer | undefined {
    const found = this.get(key);
    return found && found.freshUntil > this.now() ? found : undefined;
  }

  set(key: string, etag: string | null, body: string, keepMs: number): KeptAnswer {
    this.delete(key);
    const answer = { etag, body, freshUntil: this.now() + keepMs };
    const size = body.length + key.length;
    if (size > this.maxBytes) return answer;
    this.entries.set(key, answer);
    this.bytes += size;
    for (const [oldest, kept] of this.entries) {
      if (this.bytes <= this.maxBytes) break;
      this.entries.delete(oldest);
      this.bytes -= kept.body.length + oldest.length;
    }
    return answer;
  }

  /** GitHub said `304 Not Modified`: keep it another while. */
  renew(key: string, keepMs: number): KeptAnswer | undefined {
    const found = this.entries.get(key);
    if (found) found.freshUntil = this.now() + keepMs;
    return found;
  }

  delete(key: string): void {
    const found = this.entries.get(key);
    if (!found) return;
    this.entries.delete(key);
    this.bytes -= found.body.length + key.length;
  }

  /** Forgets every answer whose key starts with `prefix`. */
  forget(prefix: string): void {
    for (const key of [...this.entries.keys()]) if (key.startsWith(prefix)) this.delete(key);
  }

  get size(): number {
    return this.bytes;
  }
}

type Headers = { get(name: string): string | null };

/** Each installation's rate limit, as GitHub's answers report it. */
export class RateLimits {
  private readonly limits = new Map<string, { remaining: number; resetAt: number; blockedUntil: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Reads `x-ratelimit-remaining`, `x-ratelimit-reset` and, on a refusal, `retry-after`. */
  note(installationId: string, status: number, headers: Headers): void {
    const remaining = Number(headers.get('x-ratelimit-remaining'));
    const reset = Number(headers.get('x-ratelimit-reset'));
    const known = this.limits.get(installationId) ?? { remaining: Number.POSITIVE_INFINITY, resetAt: 0, blockedUntil: 0 };
    if (headers.get('x-ratelimit-remaining') !== null && Number.isFinite(remaining)) known.remaining = remaining;
    if (headers.get('x-ratelimit-reset') !== null && Number.isFinite(reset)) known.resetAt = reset * 1000;
    if (status === 429 || (status === 403 && (known.remaining === 0 || headers.get('retry-after') !== null))) {
      const retryAfter = Number(headers.get('retry-after'));
      known.blockedUntil = Number.isFinite(retryAfter) && retryAfter > 0 ? this.now() + retryAfter * 1000 : Math.max(known.resetAt, this.now() + 60_000);
    }
    this.limits.set(installationId, known);
  }

  /** Whether a GitHub answer was a refusal for the rate limit. */
  static refused(status: number, headers: Headers): boolean {
    return status === 429 || (status === 403 && (headers.get('x-ratelimit-remaining') === '0' || headers.get('retry-after') !== null));
  }

  /** When reads may ask GitHub again (ms), while the installation is at its floor or refused; else null. */
  heldUntil(installationId: string, floor = RATE_LIMIT_FLOOR): number | null {
    const known = this.limits.get(installationId);
    if (!known) return null;
    const now = this.now();
    if (known.blockedUntil > now) return known.blockedUntil;
    if (known.remaining < floor && known.resetAt > now) return known.resetAt;
    return null;
  }
}

/** "14:05 UTC", for the message when a rate limit is used up. */
export function clockUtc(ms: number): string {
  const at = new Date(ms);
  return `${String(at.getUTCHours()).padStart(2, '0')}:${String(at.getUTCMinutes()).padStart(2, '0')} UTC`;
}
