// How requests reach Otterflo Cloud: over HTTPS (`OTTERFLO_CLOUD=live`), or into the fake cloud in
// memory (`fake`, lib/fake-cloud.ts). Every service's client goes through one of these, so the
// fake exercises the same client code as the real cloud. Framework-free.

export interface TransportRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
  timeoutMs: number;
  signal?: AbortSignal;
  /**
   * Read at most this many bytes of the answer, as `bytes` (one more, to tell a longer answer):
   * the rest is never read. For raw answers, such as a file's first bytes through GitHub's
   * pass-through.
   */
  maxBytes?: number;
}

export interface TransportResponse {
  status: number;
  /** Lower-case names. */
  headers: Record<string, string>;
  text: string;
  /** With `maxBytes`: the answer's first bytes (at most `maxBytes` + 1); `text` is them as UTF-8. */
  bytes?: Uint8Array;
}

/** Throws (any error) when nothing answered: the client turns that into `unreachable`. */
export type CloudTransport = (request: TransportRequest) => Promise<TransportResponse>;

/** The real one: `fetch`, following no redirects. */
export const fetchTransport: CloudTransport = async (request) => {
  const timeout = AbortSignal.timeout(request.timeoutMs);
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body as string | Uint8Array<ArrayBuffer> | undefined,
    redirect: 'manual',
    signal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout,
  });
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  if (request.maxBytes === undefined) return { status: response.status, headers, text: await response.text() };
  const bytes = await firstBytes(response, request.maxBytes + 1);
  return { status: response.status, headers, text: new TextDecoder().decode(bytes), bytes };
};

/** A body's first `limit` bytes; the rest is never read. */
async function firstBytes(response: Response, limit: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body.getReader();
  while (length < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
  }
  await reader.cancel().catch(() => undefined);
  const out = new Uint8Array(Math.min(length, limit));
  let at = 0;
  for (const chunk of chunks) {
    if (at >= out.length) break;
    const part = chunk.subarray(0, out.length - at);
    out.set(part, at);
    at += part.length;
  }
  return out;
}
