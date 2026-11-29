import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RunnerAuthGuard } from '../runners/guards/runner-auth.guard.js';
import { RunnersModule } from '../runners/runners.module.js';
import { Run } from '../runs/entities/run.entity.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { User } from '../users/entities/user.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { RunnerSessionsController } from './controllers/runner-sessions.controller.js';
import { SessionsInternalController } from './controllers/sessions-internal.controller.js';
import { SessionsController } from './controllers/sessions.controller.js';
import { AgentSession } from './entities/agent-session.entity.js';
import { SessionSweepService } from './services/session-sweep.service.js';
import { SessionsService } from './services/sessions.service.js';

/**
 * Sessions (contracts/agent-runs.md, "Sessions"): a chat or a task plus its person, whose runs
 * share one sandbox. RunsService finds or makes a run's session as it creates the run, so this
 * module depends on runs' entity only, never on RunsModule. RunnersModule (which imports neither)
 * gives a server's runner its inbox and token check (contracts/run-locations.md, "Sessions on a server").
 */
@Module({
  imports: [TypeOrmModule.forFeature([AgentSession, Run, User]), TasksModule, SharingModule, WorkspacesModule, TokensModule, RunnersModule],
  controllers: [SessionsController, SessionsInternalController, RunnerSessionsController],
  // RunnerAuthGuard: the runner token, for `/v1/runner/sessions` (RunnersModule's guard, built here with its RunnersService).
  providers: [SessionsService, SessionSweepService, RunnerAuthGuard],
  exports: [SessionsService],
})
export class SessionsModule {}
