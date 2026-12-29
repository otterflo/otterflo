// What people and agents do with files, for the suites that read it back (History). People work
// through the mock storage service on their own token, as their apps do, so what they may do and
// the events it writes are the real ones. `log` writes lines nobody made, for the suites that need
// hundreds of them or a time of their own.
import { expect } from 'vitest';
import { eventually, type TestApp } from './test-app.js';

export type Json = Record<string, any>;
export type Person = Awaited<ReturnType<TestApp['signUp']>>;

/** Who did what a line of the log says. */
export interface By {
  person: Person;
  name: string;
  agent?: { id: string; name: string };
  runId?: string;
  device?: string;
}

export class FileWork {
  constructor(
    private readonly t: TestApp,
    private readonly ws: string,
  ) {}

  file = async (person: Person, parentId: string, name: string, token?: string): Promise<Json> =>
    (await this.call(person, 'POST', `/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, `# ${name}`, token)).node as Json;

  folder = (person: Person, parentId: string, name: string): Promise<Json> => this.call(person, 'POST', '/v1/nodes', { parentId, name, kind: 'folder' });

  /** A new version over the newest. */
  save = (person: Person, node: Json): Promise<Json> => this.call(person, 'PUT', `/v1/nodes/${node.id}/content?baseVersion=${this.versionOf(node)}`, `# ${node.name}, again`);

  rename = (person: Person, node: Json, name: string): Promise<Json> => this.call(person, 'PATCH', `/v1/nodes/${node.id}`, { name });

  /** Into another folder, with a ticket when that is in another share root. */
  move = async (person: Person, node: Json, parentId: string): Promise<Json> => {
    const across = this.t.storage.nodes.get(node.id)!.rootId !== this.t.storage.nodes.get(parentId)!.rootId;
    const ticket = across ? (await person.agent.post(`/v1/workspaces/${this.ws}/move-tickets`).send({ nodeId: node.id, parentId }).expect(201)).body.ticket : undefined;
    return this.call(person, 'PATCH', `/v1/nodes/${node.id}`, { parentId, moveTicket: ticket });
  };

  remove = (person: Person, node: Json): Promise<Json> => this.call(person, 'DELETE', `/v1/nodes/${node.id}`);

  /** An older version saved again. */
  putBack = (person: Person, node: Json, version: number): Promise<Json> => this.call(person, 'POST', `/v1/nodes/${node.id}/restore`, { version });

  /** A deleted thing brought back: one line for the thing itself, and no new version. */
  bringBack = async (by: By, node: Json): Promise<void> => {
    this.t.storage.nodes.get(node.id)!.deleted = false;
    await this.log([{ node, kind: 'restore', by }]);
  };

  /** Lines about things as they are now, but for what each says itself. */
  log = async (lines: ReadonlyArray<{ node: Json; kind: string; by: By; at?: Date } & Json>): Promise<number[]> => {
    await this.settled();
    const counter = this.t.storage.workspaces.get(this.ws)!;
    const seqs: number[] = [];
    const events = lines.map(({ node, by, at, ...said }) => {
      const now = this.t.storage.nodes.get(node.id)!;
      counter.seq += 1;
      seqs.push(counter.seq);
      return JSON.stringify({
        seq: counter.seq,
        workspaceId: this.ws,
        nodeId: now.id,
        rootId: now.rootId,
        fromRootId: null,
        parentId: now.parentId,
        nodeKind: now.kind,
        name: now.name,
        path: this.t.storage.pathOf(now),
        version: now.versions.at(-1)?.version ?? null,
        size: now.versions.at(-1)?.size ?? null,
        mediaType: now.versions.at(-1)?.mediaType ?? null,
        by: { userId: by.person.userId, name: by.name, agent: by.agent ?? null, runId: by.runId ?? null, device: by.device ?? null },
        at: (at ?? new Date()).toISOString(),
        ...said,
      });
    });
    await this.t.db.query(`INSERT INTO activity (workspace_id, seq, event) SELECT $1, (e->>'seq')::bigint, e FROM unnest($2::jsonb[]) AS e`, [this.ws, events]);
    return seqs;
  };

  /** Waits until the activity log has every change. */
  settled = (): Promise<boolean> =>
    eventually(async () => {
      const { rows } = await this.t.db.query(`SELECT count(*)::int AS lines FROM activity WHERE workspace_id = $1`, [this.ws]);
      return rows[0].lines === this.t.storage.workspaces.get(this.ws)!.seq ? true : undefined;
    });

  /** The person's own Private folder, made the first time they get a token. */
  privateRoot = async (person: Person): Promise<string> => (await person.agent.post(`/v1/workspaces/${this.ws}/storage-token`).expect(200)).body.myFilesRootId as string;

  private versionOf = (node: Json) => this.t.storage.nodes.get(node.id)!.versions.at(-1)!.version;

  private async call(person: Person, method: string, path: string, body?: Json | string, token?: string): Promise<Json> {
    const bearer = token ?? ((await person.agent.post(`/v1/workspaces/${this.ws}/storage-token`).expect(200)).body.token as string);
    const text = typeof body === 'string';
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, 'content-type': text ? 'text/markdown' : 'application/json' },
      body: body === undefined || text ? body : JSON.stringify(body),
    });
    expect(res.ok, `${method} ${path}: ${res.status} ${res.ok ? '' : await res.clone().text()}`).toBe(true);
    return res.status === 204 ? {} : ((await res.json()) as Json);
  }
}
