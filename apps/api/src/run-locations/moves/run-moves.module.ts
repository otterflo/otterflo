import { Module } from '@nestjs/common';
import { AgentSettingsModule } from '../../agent-settings/agent-settings.module.js';
import { ModelProvidersModule } from '../../model-providers/model-providers.module.js';
import { RunsModule } from '../../runs/runs.module.js';
import { SessionsModule } from '../../sessions/sessions.module.js';
import { SpendModule } from '../../spend/spend.module.js';
import { SwarmsModule } from '../../swarms/swarms.module.js';
import { WorkspacesModule } from '../../workspaces/workspaces.module.js';
import { RunLocationsModule } from '../run-locations.module.js';
import { RunMovesController } from './controllers/run-moves.controller.js';
import { RunMovesService } from './services/run-moves.service.js';
import { RunReroutesService } from './services/run-reroutes.service.js';

/**
 * Moving runs (contracts/run-locations.md, "While it works: moving" and "Before it starts:
 * rerouting"): `move` for any place, Keep waiting and the Inbox's `run_place` cards, and the sweep
 * that reroutes auto runs an away place didn't take and moves working runs whose place went away.
 * It starts and stops runs, so it sits above RunsModule and RunLocationsModule.
 */
@Module({
  imports: [RunsModule, RunLocationsModule, AgentSettingsModule, ModelProvidersModule, SpendModule, SessionsModule, WorkspacesModule, SwarmsModule],
  controllers: [RunMovesController],
  providers: [RunMovesService, RunReroutesService],
})
export class RunMovesModule {}
