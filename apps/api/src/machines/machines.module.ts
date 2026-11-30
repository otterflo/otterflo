import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { MachinesInternalController } from './controllers/machines-internal.controller.js';
import { MachinesController } from './controllers/machines.controller.js';
import { Machine } from './entities/machine.entity.js';
import { MachineSweepService } from './services/machine-sweep.service.js';
import { MachineTerminalRoutesService } from './services/machine-terminal-routes.service.js';
import { MachineTerminalsService } from './services/machine-terminals.service.js';
import { MachinesService } from './services/machines.service.js';

/**
 * People's cloud machines (contracts/agent-runs.md, "A person's cloud machine"): the machine
 * each person sets up and signs in to Claude in, its sign-in terminal's relay (on whichever API
 * instance holds it), and what the runner reports of it. Runs reach a machine through MachinesService, never the other way round.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Machine]), WorkspacesModule, AgentSettingsModule, SessionsModule],
  controllers: [MachinesController, MachinesInternalController],
  providers: [MachinesService, MachineTerminalsService, MachineTerminalRoutesService, MachineSweepService],
  exports: [MachinesService],
})
export class MachinesModule {}
