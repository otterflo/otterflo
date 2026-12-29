import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AboutKindsModule } from '../chats/about-kinds.module.js';
import { ChatMember } from '../chats/entities/chat-member.entity.js';
import { Chat } from '../chats/entities/chat.entity.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AccessRequestsController } from './controllers/access-requests.controller.js';
import { ChatAccessRequest } from './entities/chat-access-request.entity.js';
import { AccessRequestsService } from './services/access-requests.service.js';
import { ActionItemsService } from './services/action-items.service.js';
import { ChatReadersService } from './services/chat-readers.service.js';
import { ShareRootsService } from './services/share-roots.service.js';
import { HelperUsesService } from './services/helper-uses.service.js';
import { ChatUsesService } from './services/chat-uses.service.js';
import { HelperShareCheckService } from './services/helper-share-check.service.js';
import { OwnAccountUsesService } from './services/own-account-uses.service.js';
import { PluginUsesService } from './services/plugin-uses.service.js';
import { RunTitlesService } from './services/run-titles.service.js';
import { SkillStepPlaces } from './services/skill-step-places.service.js';
import { SourceUsesService } from './services/source-uses.service.js';

/**
 * Who reads a shared chat, and which folders (share roots) its parts used, for the hidden parts
 * of contracts/chat-sharing.md, the data sources its runs looked at, as which audience, and the
 * app accounts they used; what the agents a run started used, and the share-check before a chat
 * run starts them; the names of the things without a file its runs changed; the titles of the chats
 * and tasks a person's list of runs is from, as far as they can open them; and requests for access
 * to a chat. Runs and chats both build on it, so it depends on neither: what messages can be about
 * (AboutKindsModule) stands on its own.
 */

@Module({
  imports: [TypeOrmModule.forFeature([Chat, ChatMember, ChatAccessRequest]), AboutKindsModule, TasksModule, WorkspacesModule],
  controllers: [AccessRequestsController],
  providers: [ShareRootsService, ChatReadersService, AccessRequestsService, SourceUsesService, PluginUsesService, HelperUsesService, ChatUsesService, HelperShareCheckService, SkillStepPlaces, OwnAccountUsesService, ActionItemsService, RunTitlesService],
  exports: [ShareRootsService, ChatReadersService, AccessRequestsService, SourceUsesService, PluginUsesService, HelperUsesService, ChatUsesService, HelperShareCheckService, SkillStepPlaces, OwnAccountUsesService, ActionItemsService, RunTitlesService],
})
export class SharingModule {}
