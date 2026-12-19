import { Injectable, Logger } from '@nestjs/common';
import { WebServiceError } from '../../web-tools/lib/web-wire.js';
import type { LookupBackend } from '../lib/lookup-client.js';
import { type LookupAvailability, readAvailability } from '../lib/lookup-wire.js';

/** How long an answer is kept; how long after a failure before asking again. */
export const AVAILABILITY_TTL_MS = 10 * 60_000;
export const AVAILABILITY_RETRY_MS = 60_000;

const NONE: LookupAvailability = { version: null, lookups: new Map() };

interface Kept {
  at: number;
  ttl: number;
  value: LookupAvailability;
}

/**
 * Which lookups the lookup service can answer now, and their prices (contracts/lookups.md,
 * "Availability"), kept 10 minutes per backend (60 seconds after a failure, keeping what it last
 * knew). A server's own service that answers 404 has no lookups, only the web tools. Read again
 * at once after a `409 price_changed`.
 */
@Injectable()
export class LookupAvailabilityService {
  private readonly logger = new Logger(LookupAvailabilityService.name);
  private readonly kept = new Map<string, Kept>();
  private readonly inFlight = new Map<string, Promise<LookupAvailability>>();

  /** The clock; tests set their own. */
  now: () => number = () => Date.now();

  async of(backend: LookupBackend, workspaceId: string | null): Promise<LookupAvailability> {
    const key = backend.kind;
    const kept = this.kept.get(key);
    if (kept && this.now() - kept.at < kept.ttl) return kept.value;
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const read = this.read(backend, workspaceId, kept?.value ?? null).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, read);
    return read;
  }

  /** Forgets what it knows: the next read asks the service. */
  invalidate(): void {
    this.kept.clear();
  }

  private async read(backend: LookupBackend, workspaceId: string | null, last: LookupAvailability | null): Promise<LookupAvailability> {
    try {
      const value = readAvailability(await backend.availability({ workspaceId }));
      this.kept.set(backend.kind, { at: this.now(), ttl: AVAILABILITY_TTL_MS, value });
      return value;
    } catch (error) {
      // A server's own service without lookups answers 404: it serves the web tools only.
      if (error instanceof WebServiceError && error.status === 404 && backend.kind === 'own') {
        this.kept.set(backend.kind, { at: this.now(), ttl: AVAILABILITY_TTL_MS, value: NONE });
        return NONE;
      }
      this.logger.warn(`The lookup service's availability couldn't be read: ${error instanceof WebServiceError ? `${error.status} ${error.code}` : error instanceof Error ? error.message : String(error)}`);
      const value = last ?? NONE;
      this.kept.set(backend.kind, { at: this.now(), ttl: AVAILABILITY_RETRY_MS, value });
      return value;
    }
  }
}
