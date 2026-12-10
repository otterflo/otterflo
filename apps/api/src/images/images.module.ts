import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { ChatsModule } from '../chats/chats.module.js';
import { ModelProvidersModule } from '../model-providers/model-providers.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { User } from '../users/entities/user.entity.js';
import { ImageGeneration } from './entities/image-generation.entity.js';
import { ImageModelsService } from './services/image-models.service.js';
import { ImageToolsService } from './services/image-tools.service.js';

/**
 * Images (contracts/model-routing.md, "Images"): generate_image on the MCP server, for every
 * agent, on the best image model the workspace can use (its own Google key, the included image
 * models, or Otterflo Cloud's), saved in the workspace and charged through the ledger
 * (contracts/spend.md, "Images").
 */
@Module({
  imports: [TypeOrmModule.forFeature([ImageGeneration, User]), ModelProvidersModule, SpendModule, TasksModule, ChatsModule, AgentSettingsModule],
  providers: [ImageModelsService, ImageToolsService],
  exports: [ImageToolsService],
})
export class ImagesModule {}
