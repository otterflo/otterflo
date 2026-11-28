import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudModule } from '../cloud/cloud.module.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/lib/env.js';
import { RoutinesModule } from '../routines/routines.module.js';
import { Run } from '../runs/entities/run.entity.js';
import { RunsModule } from '../runs/runs.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { GithubInternalController } from './controllers/github-internal.controller.js';
import { GithubSetupController } from './controllers/github-setup.controller.js';
import { GithubWebhooksController } from './controllers/github-webhooks.controller.js';
import { GithubController } from './controllers/github.controller.js';
import { ReposController, TaskPullRequestsController, WorkspaceReposController } from './controllers/repo-mounts.controller.js';
import { RepoReadsController } from './controllers/repo-reads.controller.js';
import { GithubInstallation } from './entities/github-installation.entity.js';
import { GithubTaskBranch } from './entities/github-task-branch.entity.js';
import { RepoMount } from './entities/repo-mount.entity.js';
import { GITHUB_PROVIDER, type GithubProvider } from './lib/github-provider.js';
import { DirectGithubProvider } from './services/direct-github.provider.js';
import { FakeGithubProvider } from './services/fake-github.provider.js';
import { GithubCheckFixesService } from './services/github-check-fixes.service.js';
import { GithubCloudEventsService } from './services/github-cloud-events.service.js';
import { GithubInstallationsService } from './services/github-installations.service.js';
import { GithubRunsService } from './services/github-runs.service.js';
import { GithubWebhooksService } from './services/github-webhooks.service.js';
import { PrimaryApiGithubProvider } from './services/primaryapi-github.provider.js';
import { RepoMirrorClient } from './services/repo-mirror.client.js';
import { RepoMountsService } from './services/repo-mounts.service.js';
import { RepoReadsService } from './services/repo-reads.service.js';

/**
 * GitHub (contracts/github.md): a workspace's link to GitHub, repos mounted at paths in team
 * folders, task runs' repos and their pull requests, and GitHub's webhooks. Everything that
 * talks to GitHub goes through one GithubProvider (GITHUB_PROVIDER): `direct` (our GitHub App),
 * `fake` (in memory, for tests), or later `primaryapi`. Runs gain `repos` through RunContextParts;
 * comments and failed checks fire routines through RoutineGithubService. The MCP server's file
 * tools refuse writes in repo folders with RepoMountsService.
 */
@Module({
  imports: [TypeOrmModule.forFeature([GithubInstallation, RepoMount, GithubTaskBranch, Run]), WorkspacesModule, TokensModule, TasksModule, RunsModule, RoutinesModule, CloudModule],
  controllers: [GithubController, GithubSetupController, GithubWebhooksController, WorkspaceReposController, ReposController, RepoReadsController, TaskPullRequestsController, GithubInternalController],
  providers: [
    DirectGithubProvider,
    FakeGithubProvider,
    PrimaryApiGithubProvider,
    {
      provide: GITHUB_PROVIDER,
      inject: [ENV, DirectGithubProvider, FakeGithubProvider, PrimaryApiGithubProvider],
      useFactory: (env: Env, direct: DirectGithubProvider, fake: FakeGithubProvider, primaryApi: PrimaryApiGithubProvider): GithubProvider =>
        env.GITHUB_PROVIDER === 'fake' ? fake : env.GITHUB_PROVIDER === 'primaryapi' ? primaryApi : direct,
    },
    GithubInstallationsService,
    RepoMountsService,
    GithubRunsService,
    GithubWebhooksService,
    // GitHub's deliveries through Otterflo Cloud's events (contracts/cloud-services.md, "GitHub").
    GithubCloudEventsService,
    // "Fix the failing check": the claim on a task run, checked on GitHub (contracts/github.md).
    GithubCheckFixesService,
    // The reads of a mounted repo: a runner's mirror first, else the provider's REST (contracts/github.md, "Reads").
    RepoMirrorClient,
    RepoReadsService,
  ],
  exports: [RepoMountsService],
})
export class GithubModule {}
