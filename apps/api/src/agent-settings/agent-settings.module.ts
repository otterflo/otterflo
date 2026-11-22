import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ModelProvidersModule } from '../model-providers/model-providers.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AgentAvailabilityService } from './agent-availability.service.js';
import { AgentSettingsController } from './agent-settings.controller.js';
import { AgentSettingsService } from './agent-settings.service.js';
import { AgentSettings } from './entities/agent-settings.entity.js';

/** A workspace's agent defaults, and which agents this server can run now. */
@Module({
  imports: [TypeOrmModule.forFeature([AgentSettings]), WorkspacesModule, ModelProvidersModule],
  controllers: [AgentSettingsController],
  providers: [AgentSettingsService, AgentAvailabilityService],
  exports: [AgentSettingsService, AgentAvailabilityService],
})
export class AgentSettingsModule {}
