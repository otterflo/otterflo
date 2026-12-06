import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { Run } from '../runs/entities/run.entity.js';
import { RunsModule } from '../runs/runs.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { SwarmHelper } from './entities/swarm-helper.entity.js';
import { SwarmMessage } from './entities/swarm-message.entity.js';
import { Swarm } from './entities/swarm.entity.js';
import { SwarmEstimateService } from './services/swarm-estimate.service.js';
import { SwarmSweepService } from './services/swarm-sweep.service.js';
import { SwarmTurnsService } from './services/swarm-turns.service.js';
import { SwarmsService } from './services/swarms.service.js';

/**
 * Runs that start runs (contracts/agent-swarms.md): a lead starts helpers, each an ordinary task run
 * started through TaskRunsService, and the API supervises them from its database: their swarm, the
 * lead's park and wake, the sweep and the stop cascades. Screens say "agents"; code, the API and
 * the agents' tools say "helper". Other modules use SwarmsService (the MCP tools, spend, privacy,
 * GitHub) and SwarmTurnsService (the runner protocol).
 */
@Module({
  imports: [TypeOrmModule.forFeature([Swarm, SwarmHelper, SwarmMessage, Run]), RunsModule, TasksModule, AgentSettingsModule, WorkspacesModule],
  providers: [SwarmsService, SwarmTurnsService, SwarmSweepService, SwarmEstimateService],
  exports: [SwarmsService, SwarmTurnsService],
})
export class SwarmsModule {}
