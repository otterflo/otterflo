import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { CheckFixes } from '../../../runs/services/check-fixes.js';
import { type CheckInfo, type GithubProvider, ProviderError } from '../../lib/github-provider.js';
import { GithubCheckFixesService } from '../github-check-fixes.service.js';

const SHA = 'd'.repeat(40);
const mount = { id: 'mount-1', repo: 'acme/web', installationId: '9001' };
const linked = { branch: 'otterflo/DEV-1-add-csv-export-to-orders', prNumber: 482, prState: 'open', headSha: SHA, pushedSha: SHA, mount };
const installation = { installationId: '9001', workspaceId: 'ws-1', suspendedAt: null };

function service(options: { row?: object | null; checks?: CheckInfo[] | Error; configured?: boolean; installation?: object | null } = {}) {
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
  } as unknown as GithubProvider;
  const checkFixes = new CheckFixes();
  const verifier = new GithubCheckFixesService(branches as never, installations as never, checkFixes, provider);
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

  it('refuses every claim on a server without GitHub', async () => {
    await expect(new CheckFixes().verify(target, { pullRequest: 482, check: 'tests' })).rejects.toSatisfy((error: unknown) => error instanceof AppError && error.getStatus() === 503);
  });
});
