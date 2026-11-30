// Cloudflare Turnstile on sign-up (contracts/product-api.md, "Turnstile"): a code by email and a
// password sign-up carry a token the widget made in the web app, checked with Cloudflare's
// siteverify before any code or email goes out. Framework-free.

/** The header a token comes in. */
export const TURNSTILE_HEADER = 'x-turnstile-token';

/** What a refused token answers: `400`. */
export const TURNSTILE_FAILED = 'TURNSTILE_FAILED';
/** What a check that couldn't reach Cloudflare answers: `503`, so nothing goes out unchecked. */
export const TURNSTILE_UNAVAILABLE = 'TURNSTILE_UNAVAILABLE';

export const TURNSTILE_MESSAGES = {
  missing: "Confirm you're a person first: the check below the form hasn't finished. Try again in a moment.",
  failed: "We couldn't confirm you're a person. Try again.",
  unavailable: "We can't confirm you're a person right now. Try again in a minute.",
} as const;

/** Tokens are at most 2,048 characters (Cloudflare's limit). */
const MAX_TOKEN_LENGTH = 2048;
/** How long a check may take before it counts as unreachable. */
export const VERIFY_TIMEOUT_MS = 5_000;

export type TurnstileOutcome = { ok: true } | { ok: false; reason: 'missing' | 'failed' | 'unavailable'; detail?: string };

/** What sign-up asks of a Turnstile check. */
export interface TurnstileCheck {
  verify(token: string | null, ip: string | null): Promise<TurnstileOutcome>;
}

export interface TurnstileOptions {
  secret: string;
  /** Cloudflare's siteverify, or a fake. */
  verifyUrl: string;
  /** The hostnames the widget may run on: the web app's. A token made anywhere else is refused. */
  hostnames: readonly string[];
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Checks tokens with siteverify: `success`, and the hostname the widget ran on. */
export class TurnstileVerifier implements TurnstileCheck {
  private readonly hostnames: Set<string>;
  private readonly fetch: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: TurnstileOptions) {
    this.hostnames = new Set(options.hostnames.map((host) => host.toLowerCase()));
    this.fetch = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? VERIFY_TIMEOUT_MS;
  }

  async verify(token: string | null, ip: string | null): Promise<TurnstileOutcome> {
    const response = token?.trim() ?? '';
    if (!response) return { ok: false, reason: 'missing' };
    if (response.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'failed', detail: 'token too long' };
    let answer: { success?: unknown; hostname?: unknown; 'error-codes'?: unknown };
    try {
      const res = await this.fetch(this.options.verifyUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secret: this.options.secret, response, ...(ip ? { remoteip: ip } : {}) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) return { ok: false, reason: 'unavailable', detail: `siteverify answered ${res.status}` };
      answer = (await res.json()) as typeof answer;
    } catch (error) {
      return { ok: false, reason: 'unavailable', detail: error instanceof Error ? error.message : String(error) };
    }
    if (answer.success !== true) {
      const codes = Array.isArray(answer['error-codes']) ? answer['error-codes'].join(', ') : 'no error codes';
      // A wrong secret is ours, not the person's: say so in the log, and still refuse.
      return { ok: false, reason: 'failed', detail: codes };
    }
    const hostname = typeof answer.hostname === 'string' ? answer.hostname.toLowerCase() : '';
    if (!this.hostnames.has(hostname)) return { ok: false, reason: 'failed', detail: `made on ${hostname || 'no hostname'}` };
    return { ok: true };
  }
}
