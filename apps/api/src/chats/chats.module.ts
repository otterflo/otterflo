import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { MyFilesModule } from '../my-files/my-files.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { SearchIndexModule } from '../search/search-index.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { User } from '../users/entities/user.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AboutKindsModule } from './about-kinds.module.js';
import { ChatWorkController } from './controllers/chat-work.controller.js';
import { ChatsController } from './controllers/chats.controller.js';
import { RunMessagesController } from './controllers/run-messages.controller.js';
import { ChatEventsService } from './services/chat-events.service.js';
import { ChatFilesService } from './services/chat-files.service.js';
import { ChatRatingsService } from './services/chat-ratings.service.js';
import { ChatPostsService } from './services/chat-posts.service.js';
import { ChatSweepService } from './services/chat-sweep.service.js';
import { ChatToolsService } from './services/chat-tools.service.js';
import { ChatWorkService } from './services/chat-work.service.js';
import { ChatsService } from './services/chats.service.js';
import { ChatLeads } from './services/chat-leads.js';
import { ChatAnswers } from './services/chat-answers.js';
import { ChatMark } from './entities/chat-mark.entity.js';
import { ChatMessageRating } from './entities/chat-message-rating.entity.js';
import { ChatMember } from './entities/chat-member.entity.js';
import { ChatMessage } from './entities/chat-message.entity.js';
import { Chat } from './entities/chat.entity.js';

/** Chats, their messages and their sharing (contracts/chat-sharing.md). */
@Module({
  imports: [
    TypeOrmModule.forFeature([Chat, ChatMessage, ChatMember, ChatMark, ChatMessageRating, User]),
    WorkspacesModule,
    RunsModule,
    AgentSettingsModule,
    SharingModule,
    // Storage tokens, to find the folder of each attached file.
    TokensModule,
    // The search index's hooks (contracts/search.md).
    SearchIndexModule,
    // Attaching from the person's own My files, and From chats (contracts/product-api.md).
    MyFilesModule,
    // Deleting a chat ends its sessions (contracts/product-api.md, "Pin, archive and delete").
    SessionsModule,
    // A chat's focus: a team or a project the person may work within (contracts/product-api.md, "A chat's focus").
    TasksModule,
    // What messages are about: every kind's rules, from the modules that own them (contracts/product-api.md, "What a message is about").
    AboutKindsModule,
  ],
  // RunMessagesController: messages to a chat's agent while it works (contracts/agent-runs.md, "Messages while a run works").
  controllers: [ChatsController, RunMessagesController, ChatWorkController],
  // ChatPostsService: post_message on the MCP server (contracts/agent-runs.md, "Posts and the session").
  // ChatFilesService: a chat's own files (contracts/product-api.md, "Pasting and dropping files into a message").
  // ChatToolsService: list_chats, read_chat, update_chat and delete_chat on the MCP server (contracts/product-api.md, "Pin, archive and delete").
  // ChatSweepService: finishes deletions (contracts/product-api.md, "Pin, archive and delete").
  // ChatLeads and ChatAnswers: the swarms and decision cards modules set them (contracts/agent-swarms.md, "A lead that stays", "Asking the person").
  // ChatRatingsService: people's Good answer and Bad answer (contracts/product-api.md, "Rating an answer").
  // ChatWorkService: what each chat is about and what it changed (contracts/product-api.md, "What chats are about").
  // ChatEventsService: someone wrote in a shared chat (contracts/agents-anywhere.md, "Keeping them current").
  providers: [ChatsService, ChatPostsService, ChatFilesService, ChatToolsService, ChatSweepService, ChatLeads, ChatAnswers, ChatRatingsService, ChatWorkService, ChatEventsService],
  // ChatsService: Allow this run sends the refused message (spend/spend-requests.module.ts).
  exports: [ChatPostsService, ChatsService, ChatFilesService, ChatToolsService, ChatLeads, ChatAnswers, ChatEventsService],
})
export class ChatsModule {}
