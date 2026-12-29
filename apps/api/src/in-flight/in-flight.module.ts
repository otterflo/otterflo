import { forwardRef, Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { GithubModule } from '../github/github.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { SwarmsModule } from '../swarms/swarms.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { InFlightController } from './controllers/in-flight.controller.js';
import { InFlightService } from './services/in-flight.service.js';

/** In flight (contracts/agent-swarms.md, "In flight"): one page per person of everything their agents carry. */
@Module({
  imports: [WorkspacesModule, ApprovalsModule, RunsModule, SwarmsModule, SharingModule, forwardRef(() => GithubModule)],
  controllers: [InFlightController],
  providers: [InFlightService],
})
export class InFlightModule {}
