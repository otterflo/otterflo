// How the API reaches the web service (contracts/web-tools.md, "The wire"): Otterflo Cloud's, through
// the cloud's base client (the link's credentials and headers), or a server's own, at its URL with
// its token. Both answer the same bodies; every refusal becomes a WebServiceError. Neither logs a
// token, a query, an address or a page. Framework-free.
import type { CloudClient } from '../../cloud/lib/cloud-client.js';
import type { CloudTransport } from '../../cloud/lib/cloud-transport.js';
import { CLOUD_HEADERS, CloudError, OTTERFLO_RELEASE } from '../../cloud/lib/cloud-wire.js';
import { FETCH_TIMEOUT_MS, type FetchBody, SEARCH_TIMEOUT_MS, type SearchBody, WebServiceError } from './web-wire.js';

/** Who a call is for: the workspace (`Otterflo-Workspace`), and the hang-up of the agent's request. */
export interface WebCallContext {
  workspaceId: string;
  signal?: AbortSignal;
}

/** A web service: each call answers the service's body as it is, or throws WebServiceError. */
export interface WebBackend {
  /** `cloud` (Otterflo Cloud's) or `own` (the server's own, WEB_SERVICE_URL). */
  readonly kind: 'cloud' | 'own';
  search(body: SearchBody, context: WebCallContext): Promise<unknown>;
  fetch(body: FetchBody, context: WebCallContext): Promise<unknown>;
}

/** Otterflo Cloud's web service, under the cloud's base: `/v1/web/search` and `/v1/web/fetch`. */
export function cloudWebBackend(client: CloudClient): WebBackend {
  const send = async (path: string, body: SearchBody | FetchBody, context: WebCallContext, timeoutMs: number): Promise<unknown> => {
    try {
      const { body: answer } = await client.request({ method: 'POST', path, body, workspaceId: context.workspaceId, timeoutMs, signal: context.signal });
      return answer;
    } catch (error) {
      if (error instanceof CloudError) throw new WebServiceError(error.status, error.code, error.message, error.details, error.requestId);
      throw error;
    }
  };
  return {
    kind: 'cloud',
    search: (body, context) => send('/v1/web/search', body, context, SEARCH_TIMEOUT_MS),
    fetch: (body, context) => send('/v1/web/fetch', body, context, FETCH_TIMEOUT_MS),
  };
}

/** A server's own web service: `<baseUrl>/search` and `<baseUrl>/fetch`, with `Authorization: Bearer <token>`. */
export function ownWebBackend(options: { baseUrl: string; token: string; transport: CloudTransport }): WebBackend {
  const base = options.baseUrl.replace(/\/+$/, '');
  const send = async (path: string, body: SearchBody | FetchBody, context: WebCallContext, timeoutMs: number): Promise<unknown> => {
    let response;
    try {
      response = await options.transport({
        method: 'POST',
        url: `${base}${path}`,
        headers: {
          authorization: `Bearer ${options.token}`,
          accept: 'application/json',
          'content-type': 'application/json',
          'user-agent': `Otterflo/${OTTERFLO_RELEASE}`,
          [CLOUD_HEADERS.version]: OTTERFLO_RELEASE,
          [CLOUD_HEADERS.workspace]: context.workspaceId,
        },
        body: JSON.stringify(body),
        timeoutMs,
        signal: context.signal,
      });
    } catch (error) {
      if (context.signal?.aborted) throw error;
      throw new WebServiceError(0, 'unreachable', "The web service can't be reached right now.");
    }
    let parsed: unknown = null;
    try {
      parsed = response.text ? JSON.parse(response.text) : null;
    } catch {
      parsed = null;
    }
    if (response.status >= 300) {
      const error = parsed && typeof parsed === 'object' ? ((parsed as { error?: Record<string, unknown> }).error ?? {}) : {};
      const code = typeof error.code === 'string' ? error.code : response.status === 401 || response.status === 403 ? 'unauthorized' : response.status === 429 ? 'rate_limited' : 'unavailable';
      const details = error.details && typeof error.details === 'object' ? (error.details as Record<string, unknown>) : null;
      throw new WebServiceError(
        response.status,
        code,
        typeof error.message === 'string' ? error.message.slice(0, 500) : `The web service answered ${response.status}.`,
        details,
        response.headers[CLOUD_HEADERS.requestId] ?? null,
      );
    }
    return parsed;
  };
  return {
    kind: 'own',
    search: (body, context) => send('/search', body, context, SEARCH_TIMEOUT_MS),
    fetch: (body, context) => send('/fetch', body, context, FETCH_TIMEOUT_MS),
  };
}
