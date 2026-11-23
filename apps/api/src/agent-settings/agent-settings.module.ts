import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ModelProvidersModule } from '../model-providers/model-providers.module.js';
import { ToolRulesModule } from '../tool-rules/tool-rules.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AgentAvailabilityService } from './services/agent-availability.service.js';
import { AgentSettingsController } from './controllers/agent-settings.controller.js';
import { AgentSettingsService } from './services/agent-settings.service.js';
import { AgentsController } from './controllers/agents.controller.js';
import { AgentsService } from './services/agents.service.js';
import { AgentSettings } from './entities/agent-settings.entity.js';

/** A workspace's agent defaults, its agents and their switches, and which agents this server can run now. */
@Module({
  imports: [TypeOrmModule.forFeature([AgentSettings]), WorkspacesModule, ModelProvidersModule, ToolRulesModule],
  controllers: [AgentSettingsController, AgentsController],
  providers: [AgentSettingsService, AgentAvailabilityService, AgentsService],
  exports: [AgentSettingsService, AgentAvailabilityService],
})
export class AgentSettingsModule {}
