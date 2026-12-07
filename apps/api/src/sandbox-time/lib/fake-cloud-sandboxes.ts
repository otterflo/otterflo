// Otterflo Cloud's sandbox time in memory, mounted on the fake cloud (`OTTERFLO_CLOUD=fake`;
// refused in production): `POST /v1/instance/usage/sandboxes` as otterflo-cloud's connect service
// answers it (its sandboxes/ module), so the real reporter runs against it, and billing's
// `usage.limit` for `sandboxes`, sent when a test says. Framework-free.
import type { FakeAnswer, FakeCloud, FakeRequest } from '../../cloud/lib/fake-cloud.js';
import { FakeError } from '../../cloud/lib/fake-cloud.js';
import { CLOUD_SANDBOX_BATCH, CLOUD_SANDBOX_RECORDS_PATH } from './cloud-sandbox-records.js';

/** A record as the fake keeps it, with the instance whose key sent it. */
export interface FakeSandboxRecord {
  instanceId: string;
  workspaceId: string;
  meter: string;
  quantity: number;
  dimensions: Record<string, unknown>;
  at: string;
  ref: string;
}

const METERS = new Set(['sandbox_seconds', 'vcpu_seconds', 'memory_gib_seconds', 'paused_gib_hours']);
const REF = /^[A-Za-z0-9_.-]{1,120}:\d{1,12}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIMENSIONS = new Set(['kind', 'vcpus', 'memoryMb', 'provider', 'region', 'sessionId', 'machineId', 'runId', 'userId']);
const AHEAD_MS = 5 * 60_000;
const KEPT_MS = 400 * 86_400_000;

export class FakeCloudSandboxes {
  /** Every record stored, in order: tests read them. */
  readonly records: FakeSandboxRecord[] = [];
  private readonly refs = new Set<string>();

  constructor(private readonly cloud: FakeCloud) {}

  /** Mounts the route on the fake cloud: any key, no service to approve, no workspace header. */
  attach(): void {
    this.cloud.mount([CLOUD_SANDBOX_RECORDS_PATH], (request) => this.handle(request), { service: null, workspace: false });
  }

  /** Forgets every record: between test files. */
  reset(): void {
    this.records.length = 0;
    this.refs.clear();
  }

  /**
   * Billing's `usage.limit` for `sandboxes`, as the cloud sends it at 80%, 100% and extra time's
   * cap: for hosted, the workspace whose plan it is.
   */
  limit(
    instanceId: string,
    workspaceId: string | null,
    data: {
      state: 'warning' | 'reached';
      resetsAt: string;
      overage?: boolean;
      capReached?: boolean;
      includedSeconds?: number | null;
      /** A person's own time (the alpha's spend guard), and the deployment's plan, as the cloud sends them. */
      scope?: 'payer' | 'person';
      userId?: string;
      mode?: 'billing' | 'alpha' | 'development';
    },
  ): void {
    this.cloud.emit(instanceId, 'usage.limit', workspaceId, {
      service: 'sandboxes',
      meter: 'sandbox_seconds',
      overage: false,
      capReached: false,
      includedSeconds: null,
      ...data,
    });
  }

  private async handle(request: FakeRequest): Promise<FakeAnswer | null> {
    if (request.path !== CLOUD_SANDBOX_RECORDS_PATH) return null;
    if (request.method !== 'POST') throw new FakeError(404, 'not_found', 'Not found.');
    const records = Array.isArray(request.body.records) ? (request.body.records as Array<Record<string, unknown>>) : null;
    if (!records || records.length === 0 || records.length > CLOUD_SANDBOX_BATCH) {
      throw new FakeError(400, 'invalid', `records: 1 to ${CLOUD_SANDBOX_BATCH} usage records.`);
    }
    const now = Date.now();
    records.forEach((record, index) => {
      const at = typeof record.at === 'string' ? Date.parse(record.at) : Number.NaN;
      const dimensions = (record.dimensions ?? {}) as Record<string, unknown>;
      const problem =
        typeof record.workspaceId !== 'string' || !UUID.test(record.workspaceId)
          ? 'workspaceId'
          : typeof record.meter !== 'string' || !METERS.has(record.meter)
            ? 'meter'
            : typeof record.quantity !== 'number' || !(record.quantity >= 0)
              ? 'quantity'
              : typeof record.ref !== 'string' || !REF.test(record.ref)
                ? 'ref'
                : Number.isNaN(at) || at > now + AHEAD_MS || at < now - KEPT_MS
                  ? 'at'
                  : typeof dimensions !== 'object' || Object.keys(dimensions).some((key) => !DIMENSIONS.has(key) || typeof dimensions[key] === 'object')
                    ? 'dimensions'
                    : null;
      if (problem) throw new FakeError(400, 'invalid', `records[${index}].${problem} isn't what the wire takes.`, { field: `records.${index}.${problem}` });
    });
    let accepted = 0;
    for (const record of records) {
      const key = `${String(record.meter)}\u0000${String(record.ref)}`;
      if (this.refs.has(key)) continue;
      this.refs.add(key);
      accepted++;
      this.records.push({
        instanceId: request.instance.id,
        workspaceId: String(record.workspaceId),
        meter: String(record.meter),
        quantity: record.quantity as number,
        dimensions: (record.dimensions ?? {}) as Record<string, unknown>,
        at: String(record.at),
        ref: String(record.ref),
      });
    }
    return { status: 200, body: { accepted, duplicates: records.length - accepted } };
  }
}
