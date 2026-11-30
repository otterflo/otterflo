// Otterflo Cloud's seat records in memory, mounted on the fake cloud (`OTTERFLO_CLOUD=fake`;
// refused in production): `POST /v1/instance/usage/seats` as the contract says (contracts/
// plans-and-billing.md, "Seats: the editor records"), so the real reporter runs against it, and the
// fake billing counts active editors from what it stored. Framework-free.
import type { FakeAnswer, FakeCloud, FakeRequest } from '../../cloud/lib/fake-cloud.js';
import { FakeError } from '../../cloud/lib/fake-cloud.js';
import { HOSTED_TAG, oldestDay, SEATS_BATCH, SEATS_PATH, SERVER_TAG, utcDay } from './seats.js';

export interface FakeSeatRecord {
  instanceId: string;
  workspaceId: string;
  editor: string;
  day: string;
  ref: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class FakeCloudSeats {
  /** Every record stored, in order: tests read them. */
  readonly records: FakeSeatRecord[] = [];
  private readonly refs = new Set<string>();

  constructor(private readonly cloud: FakeCloud) {}

  attach(): void {
    this.cloud.mount([SEATS_PATH], (request) => this.handle(request), { service: null, workspace: false });
  }

  reset(): void {
    this.records.length = 0;
    this.refs.clear();
  }

  /** The distinct editors a workspace's records name on or after a day. */
  editors(workspaceId: string, since: string): string[] {
    return [...new Set(this.records.filter((record) => record.workspaceId === workspaceId && record.day >= since).map((record) => record.editor))];
  }

  private async handle(request: FakeRequest): Promise<FakeAnswer | null> {
    if (request.path !== SEATS_PATH) return null;
    if (request.method !== 'POST') throw new FakeError(404, 'not_found', 'Nothing here.');
    const records = request.body.records;
    if (!Array.isArray(records) || records.length < 1 || records.length > SEATS_BATCH) throw new FakeError(400, 'invalid', `records: 1 to ${SEATS_BATCH}.`);
    const hosted = request.instance.kind === 'hosted';
    const today = utcDay(new Date());
    const oldest = oldestDay();
    const checked: FakeSeatRecord[] = [];
    for (const [i, raw] of records.entries()) {
      const record = (raw ?? {}) as Record<string, unknown>;
      const { workspaceId, meter, editor, day, ref } = record;
      const bad = (field: string) => new FakeError(400, 'invalid', `records[${i}].${field} isn't what the contract takes.`);
      if (typeof workspaceId !== 'string') throw bad('workspaceId');
      if (meter !== 'editor_day') throw bad('meter');
      if (typeof editor !== 'string' || !(hosted ? HOSTED_TAG : SERVER_TAG).test(editor)) throw bad('editor');
      if (typeof day !== 'string' || !DAY.test(day) || day > today || day < oldest) throw bad('day');
      if (ref !== `editor_day:${workspaceId}:${day}:${editor}`) throw bad('ref');
      checked.push({ instanceId: request.instance.id, workspaceId, editor, day, ref });
    }
    const unknown = checked.find((record) => !request.instance.workspaces.has(record.workspaceId));
    if (unknown) throw new FakeError(404, 'not_found', 'This workspace isn’t registered with Otterflo Cloud.', { workspace: 'not_registered', workspaceId: unknown.workspaceId });
    let accepted = 0;
    let duplicates = 0;
    for (const record of checked) {
      const key = `${record.instanceId}:${record.ref}`;
      if (this.refs.has(key)) {
        duplicates++;
        continue;
      }
      this.refs.add(key);
      this.records.push(record);
      accepted++;
    }
    return { status: 200, body: { accepted, duplicates } };
  }
}
