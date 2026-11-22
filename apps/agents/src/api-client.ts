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

/** The product API's internal routes for the worker (`Authorization: Bearer <AGENTS_SERVICE_TOKEN>`). */
export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly serviceToken: string,
  ) {}

  /** A run's context, retrying while the API is unreachable. The result holds a model key: never log it. */
  async context(runId: string, attempts = 4): Promise<RunContext> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.fetchContext(runId);
      } catch (error) {
        if (!(error instanceof ApiError) || !error.transient || attempt >= attempts) throw error;
        await sleep(500 * 2 ** (attempt - 1));
      }
    }
  }

  /**
   * A storage token for a task run's agent (the person, as "<agent> for <person>"), for the share
   * root of the run's folder. Tokens live 10 minutes. It holds a credential: never log it.
   */
  async storageToken(runId: string, attempts = 3): Promise<{ token: string; expiresAt: string }> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.call<{ token: string; expiresAt: string }>('POST', `/internal/runs/${encodeURIComponent(runId)}/storage-token`);
      } catch (error) {
        if (!(error instanceof ApiError) || !error.transient || attempt >= attempts) throw error;
        await sleep(500 * 2 ** (attempt - 1));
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
