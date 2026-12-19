import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudModule } from '../cloud/cloud.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { WebToolsModule } from '../web-tools/web-tools.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { LookupsController } from './controllers/lookups.controller.js';
import { TeamLookupsController } from './controllers/team-lookups.controller.js';
import { LookupSetting } from './entities/lookup-setting.entity.js';
import { LookupSwitch } from './entities/lookup-switch.entity.js';
import { LookupUsage } from './entities/lookup-usage.entity.js';
import { LookupAvailabilityService } from './services/lookup-availability.service.js';
import { LookupsService } from './services/lookups.service.js';

/**
 * Built-in lookups (contracts/lookups.md): each lookup on the MCP server as a tool of its own,
 * through the lookup service (the web service's: WebToolsModule shares its backend and the
 * lookups' spend), their switches, monthly cap and the Lookups pages. Plugin accounts are read
 * with the plugins' own rules (plugin-accounts.service.ts' pure helpers), not through
 * PluginsModule, which the MCP module already depends on.
 */
@Module({
  imports: [TypeOrmModule.forFeature([LookupSetting, LookupSwitch, LookupUsage]), CloudModule, SpendModule, WebToolsModule, WorkspacesModule],
  controllers: [LookupsController, TeamLookupsController],
  providers: [LookupsService, LookupAvailabilityService],
  exports: [LookupsService],
})
export class LookupsModule {}
