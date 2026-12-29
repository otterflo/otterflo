import { isUuid } from '../../common/lib/ids.js';
import type { StorageVersion } from './storage.types.js';

/**
 * A storage service response that wasn't a success. `status` 503 with code
 * `storage_unavailable` covers network failures, timeouts and 5xx answers.
 */
export class StorageError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** For `409 conflict` on a save: the version someone else saved. */
    readonly current?: StorageVersion,
  ) {
    super(message);
    this.name = 'StorageError';
  }

  get unavailable(): boolean {
    return this.code === 'storage_unavailable';
  }
}

/** A file larger than the caller reads: its size when the response said, and the limit. */
export class FileTooLargeError extends Error {
  constructor(
    readonly size: number | null,
    readonly limit: number,
  ) {
    super(`The file is larger than ${limit} bytes.`);
    this.name = 'FileTooLargeError';
  }
}

/** A response body, read only up to `maxBytes`: a larger one is dropped with FileTooLargeError. */
export async function readCapped(response: Response, maxBytes: number): Promise<Buffer> {
  const length = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(length) && length > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new FileTooLargeError(length, maxBytes);
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new FileTooLargeError(null, maxBytes);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * One value as one segment of a storage path (`/v1/nodes/<segment>/content`): encoded, so a `/`,
 * `?` or `#` in it stays in it; never `.` or `..`, which a URL reads as a step, nor empty. Those
 * fail before any request, as not found.
 */
export function pathSegment(value: string, what = 'item'): string {
  if (value === '' || value === '.' || value === '..') throw new StorageError(404, 'not_found', `There's no ${what} by that name.`);
  return encodeURIComponent(value);
}

/**
 * An id as one segment of a storage path. The storage service names workspaces, share roots and
 * nodes by UUID, so anything else fails before any request, as not found: a value a caller passes
 * never reaches another of the service's paths.
 */
export function idSegment(id: string, what = 'item'): string {
  if (!isUuid(id)) throw new StorageError(404, 'not_found', `There's no ${what} with that id.`);
  return pathSegment(id, what);
}

export interface StorageRequest {
  method?: string;
  token: string;
  query?: Record<string, string | number | undefined>;
  json?: unknown;
  body?: Buffer;
  contentType?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/** The service couldn't be asked, or its answer broke off: neither says anything about what was asked. */
function outOfReach(error: unknown): StorageError {
  const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'is not reachable';
  return new StorageError(503, 'storage_unavailable', `The storage service ${reason}.`);
}

/** Calls the storage service. Resolves with the response for 2xx; throws StorageError otherwise. */
export async function storageFetch(baseUrl: string, path: string, request: StorageRequest): Promise<Response> {
  const url = new URL(path, `${baseUrl}/`);
  const params = new URLSearchParams(url.search);
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value !== undefined) params.set(key, String(value));
  }
  // The query after a `?` of its own, past the path: what callers put in it (a name, a path) never
  // changes where the request goes.
  url.search = '';
  const search = params.toString();
  const target = search ? `${url.href}?${search}` : url.href;
  const headers: Record<string, string> = {
    authorization: `Bearer ${request.token}`,
    accept: 'application/json',
    ...request.headers,
  };
  let body: string | Uint8Array | undefined;
  if (request.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(request.json);
  } else if (request.body !== undefined) {
    headers['content-type'] = request.contentType ?? 'application/octet-stream';
    body = new Uint8Array(request.body);
  }

  let response: Response;
  try {
    response = await fetch(target, {
      method: request.method ?? 'GET',
      headers,
      body,
      signal: AbortSignal.timeout(request.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (error) {
    throw outOfReach(error);
  }
  if (response.ok) return response;

  const text = await response.text().catch(() => '');
  let parsed: { error?: { code?: string; message?: string }; current?: StorageVersion } = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    // Not JSON; keep the status.
  }
  if (response.status >= 500) {
    throw new StorageError(503, 'storage_unavailable', `The storage service failed (${response.status}).`);
  }
  throw new StorageError(
    response.status,
    parsed.error?.code ?? `http_${response.status}`,
    parsed.error?.message ?? (text.slice(0, 200) || `The storage service answered ${response.status}.`),
    parsed.current,
  );
}

export async function storageJson<T>(baseUrl: string, path: string, request: StorageRequest): Promise<T> {
  const response = await storageFetch(baseUrl, path, request);
  if (response.status === 204) return undefined as T;
  const text = await response.text().catch((error: unknown) => {
    throw outOfReach(error);
  });
  return (text ? JSON.parse(text) : undefined) as T;
}
