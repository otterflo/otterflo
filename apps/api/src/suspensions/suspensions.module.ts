import { Module } from '@nestjs/common';
import { CloudModule } from '../cloud/cloud.module.js';
import { MachinesModule } from '../machines/machines.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { ServerSuspensionsController } from './controllers/server-suspensions.controller.js';
import { SuspensionSweepService } from './services/suspension-sweep.service.js';
import { SuspensionsService } from './services/suspensions.service.js';

/**
 * The kill switch for one workspace (contracts/product-api.md, "Suspended workspaces"): server
 * admins suspend and resume it here, and the sweep applies suspensions the host's command made.
 * The refusals are WorkspacesModule's SuspensionGate, so the modules that refuse need nothing of this one.
 */
@Module({
  imports: [CloudModule, RunsModule, SessionsModule, MachinesModule],
  controllers: [ServerSuspensionsController],
  providers: [SuspensionsService, SuspensionSweepService],
})
export class SuspensionsModule {}
