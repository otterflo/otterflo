import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { CloudError } from '../../../cloud/lib/cloud-wire.js';
import type { Env } from '../../../config/lib/env.js';
import type { ErrorReportsService } from '../../../error-reports/services/error-reports.service.js';
import type { PersonActor } from '../../../github/lib/github-actor.js';
import { type PersonCredential, ProviderCalls, type RawGithubAnswer, type RawGithubRequest } from '../../../github/lib/github-calls.js';
import { cloudProviderError } from '../../../github/lib/cloud-github.js';
import { type GithubLink, ProviderError } from '../../../github/lib/github-provider.js';
import type { PullListAsk } from '../../lib/pull-list.js';
import { PullListService } from '../pull-list.service.js';

// Error tracking at the pull request list (contracts/product-api.md, "Error tracking"): a refusal the list answers in its
// own words (its fallback, or "couldn't list") is reported with GitHub's.

const actor = { userId: 'u-alex' } as Actor;
const mount = { id: 'm-1', workspaceId: 'ws-1', teamId: 't-1', repo: 'acme/api', defaultBranch: 'main', installationId: '9001' };
const ask: PullListAsk = { state: 'open', view: 'all', author: null, checks: null, q: '', sort: 'updated', cursor: null };

/** A GitHub whose every list call answers `answer`. */
class Calls extends ProviderCalls {
  constructor(private readonly answer: () => { status?: number; body: unknown }) {
    super();
  }
  protected async sendAsApp(_link: GithubLink, _request: RawGithubRequest): Promise<RawGithubAnswer> {
    const { status = 200, body } = this.answer();
    return { status, headers: { get: () => null }, text: JSON.stringify(body) };
  }
  protected async sendAsPerson(_link: GithubLink, _actor: PersonActor, _credential: PersonCredential): Promise<RawGithubAnswer> {
    throw new Error('The list reads as the App only.');
  }
}

function service(calls: Calls) {
  const report = vi.fn();
  const installation = { installationId: '9001', workspaceId: 'ws-1', suspendedAt: null, accountLogin: 'acme', accountType: 'Organization' };
  const store = new Map<string, string>();
  const redis = {
    client: {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => {
        store.set(key, value);
        return 'OK';
      },
      del: async (key: string) => (store.delete(key) ? 1 : 0),
    },
  };
  const provider = {
    id: 'fake',
    calls,
    commitOf: async () => '',
    branches: async () => [],
    listPulls: async () => [],
    folder: async () => [],
    lastCommit: async () => null,
    file: async () => ({}),
    compare: async () => ({}),
  };
  const list = new PullListService(
    { query: async () => [] } as never,
    { get: async () => mount } as never,
    { requireConfigured: async () => undefined, forWorkspace: async () => installation, connected: () => true } as never,
    { linkOf: async () => null, peopleByLogin: async () => new Map() } as never,
    provider as never,
    { GITHUB_APP_SLUG: undefined, GITHUB_URL: 'https://github.com' } as Env,
    redis as never,
    { report } as unknown as ErrorReportsService,
  );
  return { list, report };
}

describe('the pull request list, with error tracking', () => {
  it("reports a refusal it falls back from, once, with GitHub's words, the GraphQL errors, the operation, the repo and the workspace", async () => {
    const words = "Field 'statusCheckRollup' doesn't exist on type 'Commit'";
    const { list, report } = service(
      new Calls(() => ({ body: { data: null, errors: [{ type: 'UNPROCESSABLE', path: ['query', 'repository', 'rows'], message: words }] } })),
    );
    const answer = await list.list(actor, mount.id, ask);
    expect(answer.fallback).toMatchObject({ reason: 'failed' });
    await list.list(actor, mount.id, ask);

    expect(report).toHaveBeenCalledTimes(1);
    const [kind, error, context] = report.mock.calls[0]!;
    expect(kind).toBe('github.pull_list');
    expect(context).toEqual({ workspaceId: 'ws-1', details: { repo: 'acme/api' } });
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).message).toContain(words);
    expect((error as ProviderError).reportFacts()).toMatchObject({
      githubStatus: 422,
      problemCode: null,
      operation: expect.stringMatching(/^RepoPullRequest/),
      githubErrorType: 'UNPROCESSABLE',
      githubErrorPath: ['query', 'repository', 'rows'],
      githubErrors: `UNPROCESSABLE at query.repository.rows: ${words}`,
    });
  });

  it("reports a refusal it answers in its own words without falling back, with the cloud's code and reason", async () => {
    const { list, report } = service(
      new Calls(() => {
        throw cloudProviderError(new CloudError(404, 'not_found', 'This GitHub installation isn’t linked to this workspace.', null, null, 'req_0001'));
      }),
    );
    await expect(list.list(actor, mount.id, ask)).rejects.toMatchObject({ code: 'unavailable' });
    expect(report).toHaveBeenCalled();
    const [, error, context] = report.mock.calls[0]!;
    expect(context).toEqual({ workspaceId: 'ws-1', details: { repo: 'acme/api' } });
    expect((error as ProviderError).reportFacts()).toMatchObject({ cloudCode: 'not_found', cloudRequestId: 'req_0001', problemCode: 'unavailable' });
  });
});
