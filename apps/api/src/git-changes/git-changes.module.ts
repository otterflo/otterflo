import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChatsModule } from '../chats/chats.module.js';
import { GithubTaskBranch } from '../github/entities/github-task-branch.entity.js';
import { GithubModule } from '../github/github.module.js';
import { RunnersModule } from '../runners/runners.module.js';
import { Run } from '../runs/entities/run.entity.js';
import { RunsModule } from '../runs/runs.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { GitChangesInternalController, GitChangesRunnerController } from './controllers/git-changes-internal.controller.js';
import { BranchChangesController, RepoViewsController, RunChangesController } from './controllers/git-changes.controller.js';
import { GitBranchSeen } from './entities/git-branch-seen.entity.js';
import { GitBranchSnapshot } from './entities/git-branch-snapshot.entity.js';
import { GitFileView } from './entities/git-file-view.entity.js';
import { GitTurnChange } from './entities/git-turn-change.entity.js';
import { GitTurnUndo } from './entities/git-turn-undo.entity.js';
import { GitChangesSweepService } from './services/git-changes-sweep.service.js';
import { GitChangesService } from './services/git-changes.service.js';
import { GitJobsClient } from './services/git-jobs.client.js';
import { GitUndosService } from './services/git-undos.service.js';
import { GitViewsService } from './services/git-views.service.js';

/**
 * What an agent changed in a repo (contracts/git-changes.md): each turn's changes, kept so they
 * outlive the sandbox; the whole branch and its commits; viewed marks; and Undo this turn. The
 * pull request page reuses GitViewsService and GitChangesService.branch.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([GitTurnChange, GitBranchSnapshot, GitTurnUndo, GitFileView, GitBranchSeen, GithubTaskBranch, Run]),
    GithubModule,
    RunsModule,
    ChatsModule,
    TasksModule,
    RunnersModule,
  ],
  controllers: [GitChangesInternalController, GitChangesRunnerController, RunChangesController, BranchChangesController, RepoViewsController],
  providers: [GitChangesService, GitViewsService, GitUndosService, GitJobsClient, GitChangesSweepService],
  exports: [GitChangesService, GitViewsService, GitUndosService, GitJobsClient],
})
export class GitChangesModule {}
