import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettings } from '../agent-settings/entities/agent-settings.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ModelProvider } from './entities/model-provider.entity.js';
import { ModelProvidersController } from './controllers/model-providers.controller.js';
import { ModelProvidersService } from './services/model-providers.service.js';

/** Model providers a workspace adds with its own keys. */
@Module({
  imports: [TypeOrmModule.forFeature([ModelProvider, AgentSettings]), WorkspacesModule],
  controllers: [ModelProvidersController],
  providers: [ModelProvidersService],
  exports: [ModelProvidersService],
})
export class ModelProvidersModule {}
