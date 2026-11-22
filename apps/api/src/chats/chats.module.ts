import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ChatsController } from './controllers/chats.controller.js';
import { ChatsService } from './services/chats.service.js';
import { ChatMessage } from './entities/chat-message.entity.js';
import { Chat } from './entities/chat.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([Chat, ChatMessage]), WorkspacesModule, RunsModule, AgentSettingsModule],
  controllers: [ChatsController],
  providers: [ChatsService],
})
export class ChatsModule {}
