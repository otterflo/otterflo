import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { invalid, unavailable } from '../../common/lib/errors.js';
import type { CheckFixClaim, RunFixesCheck } from '../../runs/lib/check-fix.js';
import { CheckFixes } from '../../runs/services/check-fixes.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { GITHUB_PROVIDER, type GithubProvider } from '../lib/github-provider.js';
import { FAILED_CONCLUSIONS } from '../lib/github-types.js';
import { providerProblem } from '../lib/provider-errors.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';

/**
 * "Fix the failing check" (contracts/github.md, "Fixing a failed check"): before the task run
 * starts, the pull request must be linked to the task, open, and its head commit must have that
 * check failed on GitHub. So a client can't mark a run as a check fix to reach the secrets kept
 * for fixing failed checks.
 */
@Injectable()
export class GithubCheckFixesService implements OnModuleInit {
  constructor(
    @InjectRepository(GithubTaskBranch) private readonly branches: Repository<GithubTaskBranch>,
    private readonly installations: GithubInstallationsService,
    private readonly checkFixes: CheckFixes,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
  ) {}

  onModuleInit(): void {
    this.checkFixes.set((target, claim) => this.verify(target, claim));
  }

  async verify({ workspaceId, taskId }: { workspaceId: string; taskId: string }, claim: CheckFixClaim): Promise<RunFixesCheck> {
    if (!(await this.provider.isConfigured())) throw unavailable("GitHub isn't set up on this server.");
    const number = claim.pullRequest;
    const row = await this.branches.findOne({ where: { workspaceId, taskId, prNumber: number }, relations: { mount: true } });
    if (!row?.mount) throw invalid(`Pull request #${number} isn't linked to ${taskId}.`);
    if (row.prState !== 'open') throw invalid(`Pull request #${number} is ${row.prState ?? 'not open'}, so there is no check to fix on it.`);
    const installation = await this.installations.forWorkspace(workspaceId);
    if (!installation || installation.suspendedAt || installation.installationId !== row.mount.installationId) {
      throw invalid(`GitHub isn't connected for ${row.mount.repo} right now, so its checks can't be read.`);
    }
    const sha = row.headSha ?? row.pushedSha;
    if (!sha) throw invalid(`Pull request #${number} has no commit Otterflo knows of yet. Try again in a moment.`);
    let checks;
    try {
      checks = await this.provider.checks(linkOf(installation), row.mount.repo, sha);
    } catch (error) {
      throw providerProblem(error, `GitHub didn't list the checks of #${number}.`);
    }
    const failed = checks.find((check) => check.name === claim.check && check.status === 'completed' && FAILED_CONCLUSIONS.has(check.conclusion ?? ''));
    if (!failed) throw invalid(`The check "${claim.check}" hasn't failed on #${number}'s latest commit, so there is nothing to fix.`);
    return {
      mountId: row.mount.id,
      repo: row.mount.repo,
      branch: row.branch,
      pullRequest: number,
      headSha: sha,
      check: { name: failed.name, conclusion: failed.conclusion!, url: failed.url },
    };
  }
}
