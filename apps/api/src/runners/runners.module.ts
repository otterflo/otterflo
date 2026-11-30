import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { RunnerChannelController } from './controllers/runner-channel.controller.js';
import { RunnerReleaseController } from './controllers/runner-release.controller.js';
import { RunnersController } from './controllers/runners.controller.js';
import { RunnerLease } from './entities/runner-lease.entity.js';
import { Runner } from './entities/runner.entity.js';
import { RunLeaseGuard } from './guards/run-lease.guard.js';
import { RunnerAuthGuard } from './guards/runner-auth.guard.js';
import { RunnerChannelService } from './services/runner-channel.service.js';
import { RunnerReleasesService } from './services/runner-releases.service.js';
import { RunnerSweepsService } from './services/runner-sweeps.service.js';
import { RunnerTargetsService } from './services/runner-targets.service.js';
import { RunnersService } from './services/runners.service.js';

/**
 * Remote runners (contracts/remote-runners.md): the runner on a customer's own machine, which dials
 * out with a token for one workspace. Owners and admins manage them; the runners' channel (heartbeats,
 * the work poll, claims, source replies) is here, with the guards for runner tokens and run leases.
 *
 * It needs neither runs nor sources: RunsModule, SourcesModule and McpModule import it. It writes
 * the runner protocol's Redis streams directly (src/runs/lib/run-events.ts), so no cycle forms.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Runner, RunnerLease]), WorkspacesModule, AgentSettingsModule],
  controllers: [RunnersController, RunnerChannelController, RunnerReleaseController],
  providers: [RunnersService, RunnerChannelService, RunnerTargetsService, RunnerSweepsService, RunnerReleasesService, RunnerAuthGuard, RunLeaseGuard],
  exports: [RunnersService, RunnerChannelService, RunnerTargetsService, RunnerSweepsService, RunLeaseGuard],
})
export class RunnersModule {}
