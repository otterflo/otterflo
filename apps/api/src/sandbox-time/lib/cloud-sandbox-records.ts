// Otterflo's sandbox time on its way to billing (contracts/run-locations.md, "Usage records";
// contracts/cloud-services.md, "Billing hooks"): the records this server stored, as Otterflo
// Cloud's `POST /v1/instance/usage/sandboxes` takes them. Each is stored there once per (meter,
// `ref`), so a batch sent twice is counted once. Framework-free, tested on its own.
import type { SandboxMeter, SandboxRecordDimensions } from './sandbox-time.js';

export const CLOUD_SANDBOX_RECORDS_PATH = '/v1/instance/usage/sandboxes';
/** The most one request carries (the cloud's limit). */
export const CLOUD_SANDBOX_BATCH = 500;
/** How often the reporter sends what is waiting. */
export const REPORT_EVERY_MS = 60_000;

/** One record as the cloud takes it: its dimensions flat, the sandbox's size as `vcpus` and `memoryMb`. */
export interface CloudSandboxRecord {
  workspaceId: string;
  meter: SandboxMeter;
  quantity: number;
  dimensions: Record<string, string | number>;
  at: string;
  ref: string;
}

/** The cloud's answer: stored now, and stored before (a retry). */
export interface CloudSandboxAnswer {
  accepted: number;
  duplicates: number;
}

/** A stored record, as the reporter reads it. */
export interface StoredSandboxRecord {
  id: string;
  workspace_id: string;
  meter: SandboxMeter;
  quantity: string | number;
  dimensions: SandboxRecordDimensions | Record<string, unknown>;
  at: Date;
  ref: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const PROVIDER = /^[a-z0-9_-]{1,40}$/;
const REGION = /^[A-Za-z0-9_.-]{1,40}$/;
const KINDS = new Set(['run', 'machine', 'sign_in']);

/**
 * A stored record in the cloud's shape. Dimensions the cloud's wire would refuse (a region it
 * can't name) are left out rather than refusing the record.
 */
export function toCloudRecord(row: StoredSandboxRecord): CloudSandboxRecord {
  const stored = (row.dimensions ?? {}) as Record<string, unknown>;
  const size = (stored.size ?? {}) as { vcpus?: unknown; memoryMb?: unknown };
  const dimensions: Record<string, string | number> = {};
  if (typeof stored.kind === 'string' && KINDS.has(stored.kind)) dimensions.kind = stored.kind;
  if (Number.isInteger(size.vcpus) && (size.vcpus as number) >= 1 && (size.vcpus as number) <= 256) dimensions.vcpus = size.vcpus as number;
  if (Number.isInteger(size.memoryMb) && (size.memoryMb as number) >= 128 && (size.memoryMb as number) <= 1_048_576) dimensions.memoryMb = size.memoryMb as number;
  if (typeof stored.provider === 'string' && PROVIDER.test(stored.provider)) dimensions.provider = stored.provider;
  if (typeof stored.region === 'string' && REGION.test(stored.region)) dimensions.region = stored.region;
  for (const field of ['sessionId', 'machineId'] as const) {
    const value = stored[field];
    if (typeof value === 'string' && ID.test(value)) dimensions[field] = value;
  }
  for (const field of ['runId', 'userId'] as const) {
    const value = stored[field];
    if (typeof value === 'string' && UUID.test(value)) dimensions[field] = value.toLowerCase();
  }
  return {
    workspaceId: row.workspace_id,
    meter: row.meter,
    quantity: Number(row.quantity),
    dimensions,
    at: new Date(row.at).toISOString(),
    ref: row.ref,
  };
}

/** The cloud's answer, or null when it isn't one. */
export function readCloudAnswer(body: unknown): CloudSandboxAnswer | null {
  const answer = body as Partial<CloudSandboxAnswer> | null;
  if (!answer || !Number.isInteger(answer.accepted) || !Number.isInteger(answer.duplicates)) return null;
  return { accepted: answer.accepted!, duplicates: answer.duplicates! };
}
