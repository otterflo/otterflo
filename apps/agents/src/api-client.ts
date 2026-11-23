import { setTimeout as sleep } from 'node:timers/promises';
import type { Decision, RunContext } from './protocol.js';

/** `POST /internal/runs/:runId/approvals/:approvalId/expire`. */
export interface ExpiredApproval {
  status: 'expired' | 'allowed' | 'denied';
  decision: Decision | null;
  message: string | null;
  expired: number;
}

/** The API answered with an error. `status` 0 means it could not be reached. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Worth trying again: the API was down or answered 5xx. */
  get transient(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

/** How long calls are tried while the API is unreachable or answers 5xx: an API restart. */
export const API_RETRY_MS = 60_000;
/** The longest wait between two tries. */
const MAX_RETRY_DELAY_MS = 10_000;

/** The product API's internal routes for the worker (`Authorization: Bearer <AGENTS_SERVICE_TOKEN>`). */
export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly serviceToken: string,
    /** How long to keep trying while the API is down, in ms. */
    private readonly retryMs = API_RETRY_MS,
  ) {}

  /** A run's context, tried for about a minute while the API is unreachable. The result holds a model key: never log it. */
  context(runId: string): Promise<RunContext> {
    return this.retrying(() => this.fetchContext(runId));
  }

  /**
   * A storage token for a task run's agent (the person, as "<agent> for <person>"), for the share
   * root of the run's folder, tried for about a minute while the API is unreachable. Tokens live
   * 10 minutes. It holds a credential: never log it.
   */
  storageToken(runId: string): Promise<{ token: string; expiresAt: string }> {
    return this.retrying(() => this.call<{ token: string; expiresAt: string }>('POST', `/internal/runs/${encodeURIComponent(runId)}/storage-token`));
  }

  /** Tries `work` again while the API is down (unreachable or 5xx), with waits that double, until `retryMs` has passed. */
  private async retrying<T>(work: () => Promise<T>): Promise<T> {
    const deadline = Date.now() + this.retryMs;
    for (let attempt = 1; ; attempt++) {
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof ApiError) || !error.transient) throw error;
        const wait = Math.min(MAX_RETRY_DELAY_MS, 500 * 2 ** (attempt - 1), deadline - Date.now());
        if (wait <= 0) throw error;
        await sleep(wait);
      }
    }
  }

  /**
   * Expires a coding agent's approval nobody answered in time. When the person decided at the
   * last moment, their decision comes back instead. `expired` counts the run's expired approvals.
   */
  async expireApproval(runId: string, approvalId: string): Promise<ExpiredApproval> {
    return this.call<ExpiredApproval>('POST', `/internal/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(approvalId)}/expire`);
  }

  private fetchContext(runId: string): Promise<RunContext> {
    return this.call<RunContext>('GET', `/internal/runs/${encodeURIComponent(runId)}/context`);
  }

  private async call<T>(method: 'GET' | 'POST', path: string): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.serviceToken}`, accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new ApiError(0, `The API at ${this.baseUrl} is not reachable (${error instanceof Error ? error.message : String(error)}).`);
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new ApiError(response.status, body?.error?.message ?? `The API answered ${response.status}.`);
    }
    return (await response.json()) as T;
  }
}
