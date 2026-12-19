// How the API reaches the lookup service (contracts/lookups.md, "Which lookup service"): Otterflo
// Cloud's, at `/v1/lookups/…` through the cloud's client, or a server's own, at `<WEB_SERVICE_URL>/lookups/…`
// with its token: the web tools' credentials and transport (web-tools/lib/web-client.ts). Both
// answer the same bodies; every refusal is a WebServiceError. Neither logs a token or an input.
// Framework-free.
import type { CloudClient } from '../../cloud/lib/cloud-client.js';
import type { CloudTransport } from '../../cloud/lib/cloud-transport.js';
import { cloudServiceSend, ownServiceSend, type ServiceContext, type ServiceSend, type WebCallContext } from '../../web-tools/lib/web-client.js';
import { AVAILABILITY_TIMEOUT_MS, type LookupCallBody } from './lookup-wire.js';

/** A lookup service: each call answers the service's body as it is, or throws WebServiceError. */
export interface LookupBackend {
  /** `cloud` (Otterflo Cloud's) or `own` (the server's own, WEB_SERVICE_URL). */
  readonly kind: 'cloud' | 'own';
  /** `GET …/lookups/availability`. A context without a workspace is sent with none. */
  availability(context: ServiceContext): Promise<unknown>;
  /** `POST …/lookups/:lookup`. */
  call(lookup: string, body: LookupCallBody, context: WebCallContext, timeoutMs: number): Promise<unknown>;
}

function backend(kind: 'cloud' | 'own', send: ServiceSend, base: string): LookupBackend {
  return {
    kind,
    availability: (context) =>
      // Sent with the workspace when there is one; the route needs none.
      send({ method: 'GET', path: `${base}/availability`, timeoutMs: AVAILABILITY_TIMEOUT_MS }, context),
    call: (lookup, body, context, timeoutMs) => send({ method: 'POST', path: `${base}/${encodeURIComponent(lookup)}`, body, timeoutMs }, context),
  };
}

/** Otterflo Cloud's lookup service, under the cloud's base: `/v1/lookups/availability` and `/v1/lookups/:lookup`. */
export function cloudLookupBackend(client: CloudClient): LookupBackend {
  return backend('cloud', cloudServiceSend(client), '/v1/lookups');
}

/** A server's own lookup service: `<baseUrl>/lookups/availability` and `<baseUrl>/lookups/:lookup`. */
export function ownLookupBackend(options: { baseUrl: string; token: string; transport: CloudTransport }): LookupBackend {
  return backend('own', ownServiceSend(options), '/lookups');
}
