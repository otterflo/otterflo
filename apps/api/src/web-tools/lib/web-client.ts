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

/** One request to a web service: a method, a path under its base, a body (none for a GET). */
export interface ServiceRequest {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  timeoutMs: number;
}

/** Who a request is for: a workspace (`Otterflo-Workspace`), or none for a route without one. */
export interface ServiceContext {
  workspaceId: string | null;
  signal?: AbortSignal;
}

/** Sends one request to a web service, and answers its body or throws WebServiceError. */
export type ServiceSend = (request: ServiceRequest, context: ServiceContext) => Promise<unknown>;

/** Otterflo Cloud's web service, under the cloud's base, through the cloud's client (the link's credentials). */
export function cloudServiceSend(client: CloudClient): ServiceSend {
  return async (request, context) => {
    try {
      const { body: answer } = await client.request({
        method: request.method,
        path: request.path,
        ...(request.body === undefined ? {} : { body: request.body }),
        workspaceId: context.workspaceId,
        timeoutMs: request.timeoutMs,
        signal: context.signal,
      });
      return answer;
    } catch (error) {
      if (error instanceof CloudError) throw new WebServiceError(error.status, error.code, error.message, error.details, error.requestId);
      throw error;
    }
  };
}

/** Otterflo Cloud's web service, under the cloud's base: `/v1/web/search` and `/v1/web/fetch`. */
export function cloudWebBackend(client: CloudClient): WebBackend {
  const send = cloudServiceSend(client);
  return {
    kind: 'cloud',
    search: (body, context) => send({ method: 'POST', path: '/v1/web/search', body, timeoutMs: SEARCH_TIMEOUT_MS }, context),
    fetch: (body, context) => send({ method: 'POST', path: '/v1/web/fetch', body, timeoutMs: FETCH_TIMEOUT_MS }, context),
  };
}

/** A server's own web service, at its URL with `Authorization: Bearer <token>`. */
export function ownServiceSend(options: { baseUrl: string; token: string; transport: CloudTransport }): ServiceSend {
  const base = options.baseUrl.replace(/\/+$/, '');
  return async (request, context) => {
    let response;
    try {
      response = await options.transport({
        method: request.method,
        url: `${base}${request.path}`,
        headers: {
          authorization: `Bearer ${options.token}`,
          accept: 'application/json',
          ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
          'user-agent': `Otterflo/${OTTERFLO_RELEASE}`,
          [CLOUD_HEADERS.version]: OTTERFLO_RELEASE,
          ...(context.workspaceId ? { [CLOUD_HEADERS.workspace]: context.workspaceId } : {}),
        },
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        timeoutMs: request.timeoutMs,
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
      const code = typeof error.code === 'string' ? error.code : response.status === 401 || response.status === 403 ? 'unauthorized' : response.status === 429 ? 'rate_limited' : response.status === 404 ? 'not_found' : 'unavailable';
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
}

/** A server's own web service: `<baseUrl>/search` and `<baseUrl>/fetch`, with `Authorization: Bearer <token>`. */
export function ownWebBackend(options: { baseUrl: string; token: string; transport: CloudTransport }): WebBackend {
  const send = ownServiceSend(options);
  return {
    kind: 'own',
    search: (body, context) => send({ method: 'POST', path: '/search', body, timeoutMs: SEARCH_TIMEOUT_MS }, context),
    fetch: (body, context) => send({ method: 'POST', path: '/fetch', body, timeoutMs: FETCH_TIMEOUT_MS }, context),
  };
}
