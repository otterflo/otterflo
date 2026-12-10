import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ModelProvidersModule } from '../model-providers/model-providers.module.js';
import { AgentSettings } from '../agent-settings/entities/agent-settings.entity.js';
import { SpendModule } from '../spend/spend.module.js';
import { User } from '../users/entities/user.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { DictationController } from './controllers/dictation.controller.js';
import { Dictation } from './entities/dictation.entity.js';
import { DictationEnginesService } from './services/dictation-engines.service.js';
import { DictationService } from './services/dictation.service.js';

/**
 * Dictation (contracts/product-api.md, "Dictation"): `GET` and `POST /v1/workspaces/:id/dictation`,
 * the composer's microphone, and its engines (`/dictation/engines`, `/dictation/engine`): the
 * workspace's speech providers, its OpenAI key or an OpenAI-compatible transcription model, else
 * Otterflo Cloud's dictation, charged through the ledger (contracts/spend.md, "Dictation").
 */
@Module({
  imports: [TypeOrmModule.forFeature([Dictation, AgentSettings, User]), ModelProvidersModule, SpendModule, WorkspacesModule],
  controllers: [DictationController],
  providers: [DictationService, DictationEnginesService],
})
export class DictationModule {}
