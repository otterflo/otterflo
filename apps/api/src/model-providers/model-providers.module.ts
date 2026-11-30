import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettings } from '../agent-settings/entities/agent-settings.entity.js';
import { CloudModule } from '../cloud/cloud.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { CloudModelToken } from './entities/cloud-model-token.entity.js';
import { ModelProvider } from './entities/model-provider.entity.js';
import { ModelProvidersController } from './controllers/model-providers.controller.js';
import { CloudModelsService } from './services/cloud-models.service.js';
import { ModelProvidersService } from './services/model-providers.service.js';

/**
 * Model providers a workspace adds with its own keys, and the read-only rows of models it gets
 * without one: the deployment's included models and Otterflo Cloud's (CloudModelsService: the
 * cloud's list and each run's token).
 */
@Module({
  imports: [TypeOrmModule.forFeature([ModelProvider, AgentSettings, CloudModelToken]), WorkspacesModule, CloudModule],
  controllers: [ModelProvidersController],
  providers: [ModelProvidersService, CloudModelsService],
  exports: [ModelProvidersService, CloudModelsService],
})
export class ModelProvidersModule {}
