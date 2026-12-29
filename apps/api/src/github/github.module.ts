import { forwardRef, Module } from '@nestjs/common';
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
import { GithubFakeCloudController } from './controllers/github-fake-cloud.controller.js';
import { GithubInternalController } from './controllers/github-internal.controller.js';
import { GithubSetupController } from './controllers/github-setup.controller.js';
import { GithubWebhooksController } from './controllers/github-webhooks.controller.js';
import { GithubController } from './controllers/github.controller.js';
import { ReposController, TaskPullRequestsController, WorkspaceReposController } from './controllers/repo-mounts.controller.js';
import { RepoReadsController } from './controllers/repo-reads.controller.js';
import { GithubInstallation } from './entities/github-installation.entity.js';
import { GithubTaskBranch } from './entities/github-task-branch.entity.js';
import { RepoMount } from './entities/repo-mount.entity.js';
import { GITHUB_PROVIDER, type GithubProvider, resolveGithubProvider } from './lib/github-provider.js';
import { CloudGithubProvider } from './services/cloud-github.provider.js';
import { DirectGithubProvider } from './services/direct-github.provider.js';
import { FakeGithubProvider } from './services/fake-github.provider.js';
import { GithubCheckFixesService } from './services/github-check-fixes.service.js';
import { GithubCloudEventsService } from './services/github-cloud-events.service.js';
import { GithubInstallationsService } from './services/github-installations.service.js';
import { GithubRunsService } from './services/github-runs.service.js';
import { GithubWebhooksService } from './services/github-webhooks.service.js';
import { RepoMirrorClient } from './services/repo-mirror.client.js';
import { RepoMountsService } from './services/repo-mounts.service.js';
import { McpModule } from '../mcp/mcp.module.js';
import { GithubToolsService } from './services/github-tools.service.js';
import { RepoReadsService } from './services/repo-reads.service.js';
import { RepoInfoService } from './services/repo-info.service.js';
import { RepoFileToolsService } from './services/repo-file-tools.service.js';
import { RepoMapHooksService } from './services/repo-map-hooks.service.js';
import { WorkspaceMapModule } from '../workspace-map/workspace-map.module.js';
import { Chat } from '../chats/entities/chat.entity.js';
import { ChatMessage } from '../chats/entities/chat-message.entity.js';
import { AboutKindsModule } from '../chats/about-kinds.module.js';
import { ChatsModule } from '../chats/chats.module.js';
import { RunnersModule } from '../runners/runners.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { SwarmsModule } from '../swarms/swarms.module.js';
import { ChatBranchesController } from './controllers/chat-branches.controller.js';
import { GithubRemoteController } from './controllers/github-remote.controller.js';
import { GithubBranchesService } from './services/github-branches.service.js';
import { GithubWatchService } from './services/github-watch.service.js';
import { GithubCheckLogsService } from './services/github-check-logs.service.js';
import { GithubConflictsService } from './services/github-conflicts.service.js';
import { MergeStatesService } from './services/merge-states.service.js';
import { GithubWatchSweepService } from './services/github-watch-sweep.service.js';
import { ConversationAskService } from './services/conversation-ask.service.js';
import { PullOpenerService } from './services/pull-opener.service.js';
import { RepoAboutsService } from './services/repo-abouts.service.js';

/**
 * GitHub (contracts/github.md): a workspace's link to GitHub, repos mounted at paths in team
 * folders, task runs' repos and their pull requests, and GitHub's webhooks. Everything that
 * talks to GitHub goes through one GithubProvider (GITHUB_PROVIDER, `auto` by default): `direct`
 * (this server's GitHub App), `cloud` (Otterflo's App through Otterflo Cloud) or `fake` (in
 * memory, for tests). Runs gain `repos` through RunContextParts;
 * comments and failed checks fire routines through RoutineGithubService. The MCP server's file
 * tools refuse writes in repo folders with RepoMountsService.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([GithubInstallation, RepoMount, GithubTaskBranch, Run, Chat, ChatMessage]),
    WorkspacesModule,
    TokensModule,
    TasksModule,
    RunsModule,
    RoutinesModule,
    CloudModule,
    WorkspaceMapModule,
    // A chat's branches and pull requests (contracts/github.md, "Chats"), and a Mac's pushes with its run's lease.
    ChatsModule,
    RunnersModule,
    // The agents a run starts: their branches, pull requests and results (contracts/github.md, "Agents a run starts").
    SwarmsModule,
    // What a message is about, and which folders its reader opens (contracts/product-api.md, "What a message is about").
    AboutKindsModule,
    SharingModule,
    forwardRef(() => McpModule),
  ],
  controllers: [
    GithubController,
    GithubSetupController,
    GithubWebhooksController,
    WorkspaceReposController,
    ReposController,
    RepoReadsController,
    TaskPullRequestsController,
    ChatBranchesController,
    GithubInternalController,
    GithubRemoteController,
    // The fake cloud's install page (OTTERFLO_CLOUD=fake only).
    GithubFakeCloudController,
  ],
  providers: [
    DirectGithubProvider,
    FakeGithubProvider,
    CloudGithubProvider,
    {
      provide: GITHUB_PROVIDER,
      inject: [ENV, DirectGithubProvider, FakeGithubProvider, CloudGithubProvider],
      useFactory: (env: Env, direct: DirectGithubProvider, fake: FakeGithubProvider, cloud: CloudGithubProvider): GithubProvider => {
        const id = resolveGithubProvider(env);
        return id === 'fake' ? fake : id === 'cloud' ? cloud : direct;
      },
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
    // What agents and the map say about a repo, kept on its mount (contracts/github.md, "Repo info").
    RepoInfoService,
    // The MCP file tools inside a repo folder, read only (contracts/github.md, "Agents' file tools in a repo folder").
    RepoFileToolsService,
    // The map's repo folders: a mount's info read the first time it shows, and open pull requests for describe_folder.
    RepoMapHooksService,
    // The GitHub tools on the MCP server (contracts/agents-anywhere.md, "GitHub tools").
    GithubToolsService,
    // Repo work in every conversation: chats' branches, pull requests Otterflo opened and their
    // watches, and `github.branch.updated` (contracts/github.md, "Repo work in every conversation").
    GithubBranchesService,
    GithubWatchService,
    GithubWatchSweepService,
    // The end of a failing Actions job's log, for wakes and fixes (contracts/github.md, "Logs of failing checks").
    GithubCheckLogsService,
    // Conflicts with a watched pull request's base, read after a push to the base (contracts/github.md, "Watching a pull request").
    GithubConflictsService,
    // Whether each conversation's pull request merges, kept (contracts/github.md, "Ready to merge").
    MergeStatesService,
    // The pull requests Otterflo opens for a conversation: at a task run's end, and a chat's Open pull request
    // (contracts/pull-request-review.md, "The title and description at open").
    PullOpenerService,
    // Asking Otterflo in a pull request's conversation: fix conflicts, a failed check, or an undo's conflict
    // (contracts/pull-request-review.md, "Asking Otterflo").
    ConversationAskService,
    // Messages about a repo or a branch; PullRequestsModule's pull requests keep its rule for a repo's folder.
    RepoAboutsService,
  ],
  // For the MCP server's tools, and what git parity's GitChangesModule, GithubAccountsModule and PullRequestsModule build on.
  exports: [
    GITHUB_PROVIDER,
    GithubInstallationsService,
    GithubBranchesService,
    RepoReadsService,
    RepoMountsService,
    GithubRunsService,
    GithubWatchService,
    GithubCheckLogsService,
    GithubCheckFixesService,
    MergeStatesService,
    RepoMirrorClient,
    GithubToolsService,
    RepoFileToolsService,
    PullOpenerService,
    ConversationAskService,
    RepoAboutsService,
  ],
})
export class GithubModule {}
