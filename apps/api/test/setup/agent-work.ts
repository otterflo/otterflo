// What agents did, for the suites that read it back (what chats are about, Files Home's repos).
// The suite plays the runner over HTTP and Redis: a run saves files through the MCP server on its
// own token, and a turn's changes in a repo and a push are reported as the runner and its git
// proxy report them, with their counts and commits only, so no git runs. The fake provider stands
// in for GitHub (`GITHUB_PROVIDER: 'fake'`).
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expect } from 'vitest';
import { eventually, type TestApp } from './test-app.js';

export type Json = Record<string, any>;
export type Person = Awaited<ReturnType<TestApp['signUp']>>;

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
const RUNNER = ['sandbox:docker|runner-1', 'opencode|runner-1'];
const NONE = { count: 0, additions: 0, deletions: 0 };

/** Lines and files, as a turn changed them or as a whole branch has them. */
export interface Counts {
  added: number;
  removed: number;
  files: number;
}

export class AgentWork {
  private readonly installation = String(700_000 + Math.floor(Math.random() * 100_000));
  /** Each branch's last commit, by its name. */
  private readonly tips = new Map<string, string>();
  /** Each run's connection to the MCP server. */
  private readonly clients = new Map<string, Client>();
  private made = 0;

  constructor(
    private readonly t: TestApp,
    private readonly ws: string,
    private readonly owner: Person,
  ) {}

  /** Agents can run and save files without asking, and GitHub is connected, with these repos. */
  async start(repos: readonly string[]): Promise<void> {
    for (const field of RUNNER) await this.t.redis.hset('otterflo:agents:available', field, String(Date.now() + 600_000));
    await this.owner.agent.put(`/v1/workspaces/${this.ws}/tool-rules`).send({ tool: 'write_file', rule: 'allowed' }).expect(200);
    const { FakeGithubProvider } = await import('../../src/github/services/fake-github.provider.js');
    const fake = this.t.app.get(FakeGithubProvider);
    fake.addInstallation(this.installation, 'acme');
    for (const repo of repos) fake.addRepo(this.installation, repo, { defaultBranch: 'main' });
    const { url } = (await this.owner.agent.post(`/v1/workspaces/${this.ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await this.owner.agent.get(`/v1/github/setup?installation_id=${this.installation}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
  }

  async stop(): Promise<void> {
    for (const client of this.clients.values()) await client.close().catch(() => undefined);
    await this.t.redis.hdel('otterflo:agents:available', ...RUNNER);
  }

  /** A repo in a folder of the workspace. */
  async mount(repo: string, path: string): Promise<Json> {
    return (await this.owner.agent.post(`/v1/workspaces/${this.ws}/plugins/repos`).send({ repo, path }).expect(201)).body;
  }

  /** A message to a chat's agent; answers its run, which works until `end`. */
  async ask(person: Person, chatId: string, content = 'Go on'): Promise<string> {
    return (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'opencode' } }).expect(201)).body.runId;
  }

  /** An agent started on a task; answers its run. */
  async startTask(person: Person, taskId: string): Promise<string> {
    return (await person.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${this.ws}`).send({ agent: 'opencode' }).expect(201)).body.id;
  }

  /** The run waits for agents it started, with what it saved so far on record, as its runner parks it. */
  async park(runId: string, changedFiles: readonly string[]): Promise<void> {
    const data = { turn: 1, usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles, conflicts: [] };
    await this.t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'run.parked', 'data', JSON.stringify(data));
    await eventually(async () => ((await this.t.db.query(`SELECT 1 FROM runs WHERE id = $1 AND changed_files <> '[]'::jsonb`, [runId])).rowCount ? true : undefined));
  }

  /** Ends a run as its runner would, and waits until its files are counted. */
  async end(runId: string, changedFiles: readonly string[] = []): Promise<void> {
    const data = { status: 'finished', summary: 'Done.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles };
    await this.t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'run.finished', 'data', JSON.stringify(data));
    await eventually(async () => {
      const { rows } = await this.t.db.query(`SELECT finished_at, file_changes FROM runs WHERE id = $1`, [runId]);
      return rows[0].finished_at && (!changedFiles.length || rows[0].file_changes) ? true : undefined;
    });
  }

  /** A tool the run calls on the MCP server; answers what it said. */
  async call(runId: string, name: string, args: Json): Promise<Json> {
    const client = this.clients.get(runId) ?? (await this.connect(runId));
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  }

  /** Text of the run's agent, as its runner reports it: a message in the run's chat. */
  async say(runId: string, text: string): Promise<void> {
    await this.t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'message.completed', 'data', JSON.stringify({ text }));
    await eventually(async () => ((await this.t.db.query(`SELECT 1 FROM chat_messages WHERE run_id = $1 AND role = 'assistant' AND content = $2`, [runId, text])).rowCount ? true : undefined));
  }

  /** A file the run saves; with `baseVersion`, over that version. Answers it as the storage service has it. */
  async save(runId: string, path: string, content: string, baseVersion?: number): Promise<Json> {
    await this.call(runId, 'write_file', { path, content, baseVersion });
    const { token } = (await this.owner.agent.post(`/v1/workspaces/${this.ws}/storage-token`).expect(200)).body;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/resolve?path=${encodeURIComponent(path)}`, { headers: { authorization: `Bearer ${token}` } });
    return (await res.json()) as Json;
  }

  /** The run made its conversation's branch in a repo, as its runner says the first time the agent changes something there. */
  async branch(runId: string, mount: Json): Promise<string> {
    const { branch } = (await this.context(runId)).repos.find((repo: Json) => repo.mountId === mount.id) as { branch: string };
    const res = await this.internal(`/${runId}/github/branches`, { mountId: mount.id, branch });
    expect(res.status, await res.text()).toBe(200);
    return branch;
  }

  /**
   * One turn's changes in a repo: its commits' subjects, oldest first, what it changed, and the
   * whole branch as it left it. Answers the branch and its last commit.
   */
  async turn(runId: string, mount: Json, did: { turn?: number; subjects: string[]; changed: Counts; whole: Counts }): Promise<{ branch: string; sha: string }> {
    const branch = (await this.context(runId)).repos.find((repo: Json) => repo.mountId === mount.id).branch as string;
    const tip = `${mount.id}:${branch}`;
    const start = this.tips.get(tip) ?? this.commit();
    const commits = did.subjects.map((subject) => ({ sha: this.commit(), subject, author: 'OpenCode for Alex Morgan', date: new Date().toISOString() }));
    const sha = commits.at(-1)?.sha ?? start;
    const res = await this.internal(`/${runId}/turns/${did.turn ?? 1}/changes`, {
      mountId: mount.id,
      branch,
      baseBranch: 'main',
      startSha: start,
      endSha: sha,
      startClean: true,
      endClean: true,
      commits,
      commitCount: commits.length,
      ...changes(did.changed),
      snapshot: { mergeBase: start, ...changes(did.whole) },
    });
    expect(res.status, await res.text()).toBe(204);
    this.tips.set(tip, sha);
    return { branch, sha };
  }

  /** The run pushed its conversation's branch, and the git proxy (or the app, on a Mac) said so. */
  async push(runId: string, mount: Json, branch: string, sha = this.commit()): Promise<void> {
    const res = await this.internal(`/${runId}/github/pushes`, { mountId: mount.id, branch, before: '0'.repeat(40), after: sha, commits: 1, forced: false });
    expect(res.status, await res.text()).toBe(204);
  }

  /** The run starts working, with its connection to the MCP server. */
  private async connect(runId: string): Promise<Client> {
    const { mcp } = await this.context(runId);
    await this.t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'run.started', 'data', '{}');
    await eventually(async () => ((await this.t.db.query(`SELECT status FROM runs WHERE id = $1`, [runId])).rows[0].status === 'running' ? true : undefined));
    const client = new Client({ name: 'otterflo-agent', version: '0.0.1' });
    this.clients.set(runId, client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${this.t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
    return client;
  }

  private async context(runId: string): Promise<Json> {
    return (await (await fetch(`${this.t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  }

  private internal(path: string, body: Json): Promise<Response> {
    return fetch(`${this.t.url}/internal/runs${path}`, { method: 'POST', headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  /** A commit's id: nothing here reads one. */
  private commit(): string {
    this.made += 1;
    return createHash('sha1').update(`${this.installation}:${this.made}`).digest('hex');
  }
}

/** Files with these counts in all, as a report lists them: the first has every line. */
function changes({ added, removed, files }: Counts): Json {
  return {
    files: Array.from({ length: files }, (_, n) => ({ path: `src/file-${n}.ts`, oldPath: null, status: 'modified', additions: n ? 0 : added, deletions: n ? 0 : removed, binary: false, generated: false, omitted: null, oldSha: null, newSha: null, mode: null, patch: null })),
    moreFiles: NONE,
    additions: added,
    deletions: removed,
  };
}
