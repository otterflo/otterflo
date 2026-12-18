import { describe, expect, it } from 'vitest';
import { deriveSourceKey, open, seal } from '../../../sources/lib/envelope.js';
import { GitJobError, GitJobsClient } from '../git-jobs.client.js';
import type { RevertTurnJob } from '../../lib/git-jobs.js';

const TOKEN = 'unit-agents-token';
const key = deriveSourceKey(TOKEN);

const job: RevertTurnJob = {
  op: 'revert_turn',
  runId: 'r1',
  workspaceId: 'w1',
  repo: 'acme/api',
  defaultBranch: 'main',
  branch: 'otterflo/chat-1',
  upstream: { url: 'https://git.example/acme/api.git', authorization: 'Basic c2VjcmV0' },
  startSha: 'a'.repeat(40),
  endSha: 'b'.repeat(40),
  author: { name: 'Otterflo for Alex Morgan', email: 'agents@otterflo.invalid' },
  message: 'Undo "Add a header"',
};

/** Redis as the client uses it; `answer` plays the runner for each job it sees. */
function redis(options: { readers: boolean; answer?: (id: string, body: Record<string, unknown>) => unknown }) {
  const sent: Array<{ stream: string; id: string; sealed: string }> = [];
  let reply: string | null = null;
  const client = {
    zrangebyscore: async () => (options.readers ? ['runner-1'] : []),
    xadd: async (stream: string, ...rest: string[]) => {
      const id = rest[rest.indexOf('id') + 1]!;
      const sealed = rest[rest.indexOf('sealed') + 1]!;
      sent.push({ stream, id, sealed });
      const body = JSON.parse(open(key, `git-job:${id}`, sealed)!.toString('utf8')) as Record<string, unknown>;
      const answer = options.answer?.(id, body);
      if (answer !== undefined) reply = seal(key, `git-job-reply:${id}`, Buffer.from(JSON.stringify(answer), 'utf8'));
      return '1-0';
    },
    duplicate: () => ({ blpop: async (listKey: string) => (reply ? [listKey, reply] : null), disconnect: () => undefined }),
  };
  return { service: { client } as never, sent };
}

describe('GitJobsClient', () => {
  it('sends a sealed job and opens the runner’s sealed reply', async () => {
    let seen: Record<string, unknown> = {};
    const fake = redis({ readers: true, answer: (_id, body) => ((seen = body), { ok: true, result: { state: 'done', sha: 'c'.repeat(40), partial: false } }) });
    const client = new GitJobsClient(fake.service, { AGENTS_SERVICE_TOKEN: TOKEN } as never);
    expect(await client.run(job)).toEqual({ ok: true, result: { state: 'done', sha: 'c'.repeat(40), partial: false } });
    expect(fake.sent[0]!.stream).toBe('otterflo:git-jobs');
    // The upstream travels sealed: never in the clear.
    expect(fake.sent[0]!.sealed).not.toContain('c2VjcmV0');
    expect(seen).toMatchObject({ op: 'revert_turn', repo: 'acme/api', upstream: job.upstream, id: fake.sent[0]!.id });
    expect(typeof seen.expiresAt).toBe('string');
  });

  it('says no_runner without a runner serving jobs or a service token, and timeout when none answers', async () => {
    await expect(new GitJobsClient(redis({ readers: false }).service, { AGENTS_SERVICE_TOKEN: TOKEN } as never).run(job)).rejects.toEqual(new GitJobError('no_runner'));
    await expect(new GitJobsClient(redis({ readers: true }).service, { AGENTS_SERVICE_TOKEN: undefined } as never).run(job)).rejects.toEqual(new GitJobError('no_runner'));
    const silent = new GitJobsClient(redis({ readers: true }).service, { AGENTS_SERVICE_TOKEN: TOKEN } as never);
    silent.waitMs = 1000;
    await expect(silent.run(job)).rejects.toEqual(new GitJobError('timeout'));
  });

  it('refuses a reply sealed with another key', async () => {
    const other = deriveSourceKey('another-token');
    const fake = redis({ readers: true });
    const client = new GitJobsClient(
      {
        client: {
          ...(fake.service as unknown as { client: object }).client,
          duplicate: () => ({ blpop: async (k: string) => [k, seal(other, 'git-job-reply:x', Buffer.from('{}'))], disconnect: () => undefined }),
        },
      } as never,
      { AGENTS_SERVICE_TOKEN: TOKEN } as never,
    );
    await expect(client.run(job)).rejects.toEqual(new GitJobError('unavailable'));
  });
});
