// Editors on their way to Otterflo Cloud (contracts/plans-and-billing.md, "Counting editors" and
// "Seats: the editor records"): who saved a change or started a run in a workspace on a UTC day, as
// `editor_day` records for `POST /v1/instance/usage/seats`. Each is stored there once per (meter,
// `ref`), so a batch sent twice counts once. Framework-free.
import { randomBytes } from 'node:crypto';

export const SEATS_PATH = '/v1/instance/usage/seats';
/** The most one request carries (the cloud's limit). */
export const SEATS_BATCH = 500;
/** How often the reporter sends what waits. */
export const SEATS_REPORT_EVERY_MS = 60_000;
/** The cloud takes days at most this many back; older ones are left out. */
export const SEATS_MAX_DAYS_BACK = 35;

/** A hosted person's editor tag: their hosted user id (Free's allowances are per person). */
export const hostedEditorTag = (userId: string): string => `user:${userId.toLowerCase()}`;

/** A self-hosted server's tag for a person: `server-person:` and 32 random base64url characters, kept in `seat_tags`. */
export const newSeatTag = (): string => `server-person:${randomBytes(24).toString('base64url')}`;

export const HOSTED_TAG = /^user:[A-Za-z0-9_-]{1,64}$/;
export const SERVER_TAG = /^server-person:[A-Za-z0-9_-]{32}$/;

/** The UTC day a moment falls on, `YYYY-MM-DD`. */
export const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

/** The oldest day the cloud still takes. */
export function oldestDay(now = new Date()): string {
  return utcDay(new Date(now.getTime() - SEATS_MAX_DAYS_BACK * 86_400_000));
}

/** A day as `YYYY-MM-DD`, whether the database gave a string or a Date. */
export function dayOf(value: string | Date): string {
  return typeof value === 'string' ? value.slice(0, 10) : utcDay(value);
}

export interface SeatRecord {
  workspaceId: string;
  meter: 'editor_day';
  editor: string;
  day: string;
  ref: string;
}

/** One record, its `ref` exactly as the cloud wants it: `editor_day:<workspaceId>:<day>:<editor>`. */
export function seatRecord(workspaceId: string, day: string, editor: string): SeatRecord {
  const workspace = workspaceId.toLowerCase();
  return { workspaceId: workspace, meter: 'editor_day', editor, day, ref: `editor_day:${workspace}:${day}:${editor}` };
}

/** The cloud's answer, or null when it isn't the contract's. */
export function readSeatsAnswer(body: unknown): { accepted: number; duplicates: number } | null {
  if (!body || typeof body !== 'object') return null;
  const { accepted, duplicates } = body as { accepted?: unknown; duplicates?: unknown };
  return Number.isInteger(accepted) && Number.isInteger(duplicates) ? { accepted: accepted as number, duplicates: duplicates as number } : null;
}

/** What makes a change event count its person as an editor: a file saved by the person, not an agent. */
const EDIT_KINDS = new Set(['create', 'update', 'rename', 'move', 'delete', 'restore']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The person a change event makes an editor that day, or null: a file the person changed
 * themselves (`by.agent` null). An agent's change counts nobody here: its run counted its starter,
 * and a person who keeps an agent's change counts when they keep it (file reviews).
 */
export function editorOfChange(event: { workspaceId?: unknown; nodeKind?: unknown; kind?: unknown; by?: unknown; at?: unknown }): { workspaceId: string; userId: string; day: string } | null {
  if (typeof event.workspaceId !== 'string' || !UUID.test(event.workspaceId)) return null;
  if (event.nodeKind !== 'file' || typeof event.kind !== 'string' || !EDIT_KINDS.has(event.kind)) return null;
  const by = event.by as { userId?: unknown; agent?: unknown } | null | undefined;
  if (!by || by.agent || typeof by.userId !== 'string' || !UUID.test(by.userId)) return null;
  const at = typeof event.at === 'string' && !Number.isNaN(Date.parse(event.at)) ? new Date(event.at) : new Date();
  return { workspaceId: event.workspaceId.toLowerCase(), userId: by.userId.toLowerCase(), day: utcDay(at) };
}
