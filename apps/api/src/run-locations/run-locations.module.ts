import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { SandboxTimeModule } from '../sandbox-time/sandbox-time.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { RunLocationSettingsController } from './controllers/run-location-settings.controller.js';
import { RunOrdersController } from './controllers/run-orders.controller.js';
import { RunOrder } from './entities/run-order.entity.js';
import { RunPlacement } from './entities/run-placement.entity.js';
import { WorkspaceRunLocations } from './entities/workspace-run-locations.entity.js';
import { PlacesService } from './services/places.service.js';
import { RunLocationSettingsService } from './services/run-location-settings.service.js';
import { RunLocationsService } from './services/run-locations.service.js';
import { RunOrdersService } from './services/run-orders.service.js';

/**
 * Run locations (contracts/run-locations.md, stream 1): each person's run order, the workspace's
 * bounds, the places for the picker, and placing a run (`where: "auto"` and `cloud`) with where it
 * went. It needs no runs: RunsModule imports it for `prepare` and `insert` (the hooks). Moving runs
 * and the reroute sweep, which start and stop runs, are RunMovesModule (`./moves`).
 */
@Module({
  imports: [TypeOrmModule.forFeature([RunOrder, WorkspaceRunLocations, RunPlacement]), WorkspacesModule, AgentSettingsModule, SandboxTimeModule],
  controllers: [RunOrdersController, RunLocationSettingsController],
  providers: [RunLocationSettingsService, PlacesService, RunOrdersService, RunLocationsService],
  exports: [RunLocationSettingsService, PlacesService, RunOrdersService, RunLocationsService],
})
export class RunLocationsModule {}
