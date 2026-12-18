import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { CheckFixes } from '../../../runs/services/check-fixes.js';
import { type CheckInfo, type GithubProvider, type JobLog, ProviderError } from '../../lib/github-provider.js';
import { GithubCheckFixesService } from '../github-check-fixes.service.js';
import { GithubCheckLogsService } from '../github-check-logs.service.js';

const SHA = 'd'.repeat(40);
const mount = { id: 'mount-1', repo: 'acme/web', installationId: '9001' };
const linked = { branch: 'otterflo/DEV-1-add-csv-export-to-orders', prNumber: 482, prState: 'open', headSha: SHA, pushedSha: SHA, mount };
const installation = { installationId: '9001', workspaceId: 'ws-1', suspendedAt: null };

function service(options: { row?: object | null; checks?: CheckInfo[] | Error; configured?: boolean; installation?: object | null; logs?: Record<string, JobLog | Error> } = {}) {
  const asked: Array<{ where: object }> = [];
  const branches = {
    findOne: async (query: { where: { prNumber: number } }) => {
      asked.push(query);
      const row = options.row === undefined ? linked : options.row;
      return row && (row as { prNumber: number }).prNumber === query.where.prNumber ? row : null;
    },
  };
  const installations = { forWorkspace: async () => (options.installation === undefined ? installation : options.installation) };
  const provider = {
    isConfigured: async () => options.configured ?? true,
    checks: async () => {
      if (options.checks instanceof Error) throw options.checks;
      return options.checks ?? [];
    },
    jobLog: async (_link: unknown, _repo: string, jobId: string) => {
      const log = options.logs?.[jobId];
      if (log instanceof Error) throw log;
      return log ?? null;
    },
  } as unknown as GithubProvider;
  const checkFixes = new CheckFixes();
  const verifier = new GithubCheckFixesService(branches as never, installations as never, checkFixes, provider, new GithubCheckLogsService(provider));
  verifier.onModuleInit();
  return { checkFixes, asked };
}

const target = { workspaceId: 'ws-1', taskId: 'DEV-1' };
const failure = (claim: { pullRequest: number; check: string }, options: Parameters<typeof service>[0]) =>
  service(options)
    .checkFixes.verify(target, claim)
    .then(
      () => null,
      (error: unknown) => (error instanceof AppError ? { status: error.getStatus(), message: error.message } : error),
    );

const checks: CheckInfo[] = [
  { name: 'tests', status: 'completed', conclusion: 'failure', url: 'https://github.com/acme/web/runs/1' },
  { name: 'lint', status: 'completed', conclusion: 'success', url: null },
  { name: 'build', status: 'in_progress', conclusion: null, url: null },
];

describe('"Fix the failing check": the claim, checked', () => {
  it('marks the run when the pull request is the task\'s and the check failed on its head commit', async () => {
    const { checkFixes, asked } = service({ checks });
    await expect(checkFixes.verify(target, { pullRequest: 482, check: 'tests' })).resolves.toEqual({
      mountId: 'mount-1',
      repo: 'acme/web',
      branch: 'otterflo/DEV-1-add-csv-export-to-orders',
      pullRequest: 482,
      headSha: SHA,
      check: { name: 'tests', conclusion: 'failure', url: 'https://github.com/acme/web/runs/1' },
    });
    expect(asked[0]).toMatchObject({ where: { workspaceId: 'ws-1', taskId: 'DEV-1', prNumber: 482 } });
  });

  it("refuses a pull request that isn't linked to the task, or isn't open", async () => {
    expect(await failure({ pullRequest: 7, check: 'tests' }, { checks })).toEqual({ status: 400, message: "Pull request #7 isn't linked to DEV-1." });
    expect(await failure({ pullRequest: 482, check: 'tests' }, { checks, row: { ...linked, prState: 'merged' } })).toMatchObject({ status: 400, message: expect.stringContaining('is merged') });
  });

  it("refuses a check that passed, is still running, or isn't there", async () => {
    for (const check of ['lint', 'build', 'deploy']) {
      expect(await failure({ pullRequest: 482, check }, { checks })).toEqual({
        status: 400,
        message: `The check "${check}" hasn't failed on #482's latest commit, so there is nothing to fix.`,
      });
    }
  });

  it("refuses when GitHub isn't set up, isn't connected for the repo, or can't be reached", async () => {
    expect(await failure({ pullRequest: 482, check: 'tests' }, { checks, configured: false })).toMatchObject({ status: 503 });
    expect(await failure({ pullRequest: 482, check: 'tests' }, { checks, installation: null })).toMatchObject({ status: 400 });
    expect(await failure({ pullRequest: 482, check: 'tests' }, { checks, installation: { ...installation, suspendedAt: new Date() } })).toMatchObject({ status: 400 });
    expect(await failure({ pullRequest: 482, check: 'tests' }, { checks: new ProviderError(0, 'unreachable') })).toMatchObject({ status: 503 });
  });

  it("counts a startup failure and a commit status's failure as failed, never a canceled check", async () => {
    const more: CheckInfo[] = [
      { name: 'workflow', status: 'completed', conclusion: 'startup_failure', url: null },
      { name: 'ci/jenkins', status: 'completed', conclusion: 'failure', url: 'https://ci.acme.example/1', source: 'status' },
      { name: 'superseded', status: 'completed', conclusion: 'cancelled', url: null },
    ];
    const { checkFixes } = service({ checks: more });
    await expect(checkFixes.verify(target, { pullRequest: 482, check: 'workflow' })).resolves.toMatchObject({ check: { name: 'workflow', conclusion: 'startup_failure' } });
    await expect(checkFixes.verify(target, { pullRequest: 482, check: 'ci/jenkins' })).resolves.toMatchObject({ check: { name: 'ci/jenkins', conclusion: 'failure' } });
    expect(await failure({ pullRequest: 482, check: 'superseded' }, { checks: more })).toMatchObject({ status: 400 });
  });

  it("adds the end of a failed Actions job's log, and starts without it when the log can't be read", async () => {
    const actions: CheckInfo[] = [{ name: 'tests', status: 'completed', conclusion: 'failure', url: 'https://github.com/acme/web/runs/1', jobId: '31415926535' }];
    const log = '2026-12-17T10:04:05.1234567Z \u001b[31mFAIL\u001b[0m src/export.test.ts\n2026-12-17T10:04:05.2Z Expected 3, got 2\n';
    const verified = await service({ checks: actions, logs: { '31415926535': { text: log, truncated: false } } }).checkFixes.verify(target, { pullRequest: 482, check: 'tests' });
    expect(verified.logs).toEqual([{ check: 'tests', jobId: '31415926535', url: 'https://github.com/acme/web/runs/1', tail: 'FAIL src/export.test.ts\nExpected 3, got 2', truncated: false }]);
    // The claim kept on the run is the same with or without a log.
    const { logs: _logs, ...claim } = verified;
    expect(claim).toMatchObject({ pullRequest: 482, check: { name: 'tests' } });

    const without = await service({ checks: actions, logs: { '31415926535': new ProviderError(403, 'not granted') } }).checkFixes.verify(target, { pullRequest: 482, check: 'tests' });
    expect(without.logs).toBeUndefined();
    expect(without).toMatchObject({ pullRequest: 482, check: { name: 'tests' } });
  });

  it('refuses every claim on a server without GitHub', async () => {
    await expect(new CheckFixes().verify(target, { pullRequest: 482, check: 'tests' })).rejects.toSatisfy((error: unknown) => error instanceof AppError && error.getStatus() === 503);
  });
});
