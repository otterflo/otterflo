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
}

export interface TransportResponse {
  status: number;
  /** Lower-case names. */
  headers: Record<string, string>;
  text: string;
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
  return { status: response.status, headers, text: await response.text() };
};
