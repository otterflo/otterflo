import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { ChatsModule } from '../chats/chats.module.js';
import { ModelProvidersModule } from '../model-providers/model-providers.module.js';
import { SearchIndexModule } from '../search/search-index.module.js';
import { SearchModule } from '../search/search.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { User } from '../users/entities/user.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { SearchAnswersController } from './controllers/search-answers.controller.js';
import { SearchAnswer } from './entities/search-answer.entity.js';
import { AnswerChatsService } from './services/answer-chats.service.js';
import { AnswerModelsService } from './services/answer-models.service.js';
import { AnswerSourcesService } from './services/answer-sources.service.js';
import { KeptAnswersService } from './services/kept-answers.service.js';
import { SearchAnswersService } from './services/search-answers.service.js';

/**
 * Answers in Search (contracts/search.md, "Answers"): `POST /v1/workspaces/:id/search/answers`,
 * streamed, from the sources the search finds for the caller, on the workspace's fast model and
 * key, charged through the ledger (contracts/spend.md, "Search answers"); and Open as chat.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([SearchAnswer, User]),
    SearchModule,
    SearchIndexModule,
    SharingModule,
    WorkspacesModule,
    ModelProvidersModule,
    AgentSettingsModule,
    SpendModule,
    ChatsModule,
  ],
  controllers: [SearchAnswersController],
  providers: [SearchAnswersService, AnswerSourcesService, AnswerModelsService, AnswerChatsService, KeptAnswersService],
  // AnswerModelsService: memory's extraction calls the same fast model (contracts/memory.md, "The model and the call").
  exports: [AnswerModelsService],
})
export class SearchAnswersModule {}
