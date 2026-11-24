import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { ChatsModule } from '../chats/chats.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { SpendRequestsInboxController } from './controllers/spend-requests-inbox.controller.js';
import { SpendRequestsController } from './controllers/spend-requests.controller.js';
import { SpendGrant } from './entities/spend-grant.entity.js';
import { SpendRequest } from './entities/spend-request.entity.js';
import { SpendRequestsService } from './services/spend-requests.service.js';
import { SpendModule } from './spend.module.js';

/**
 * Asking to go over a monthly budget (contracts/spend.md, "Asking to go over"): requests, and
 * Allow this run and Raise the budget, which start the run as its person. Its own module beside
 * SpendModule, because starting runs needs the runs and chats modules, which need SpendModule.
 */
@Module({
  imports: [TypeOrmModule.forFeature([SpendRequest, SpendGrant]), SpendModule, WorkspacesModule, AgentSettingsModule, RunsModule, TasksModule, ChatsModule],
  controllers: [SpendRequestsController, SpendRequestsInboxController],
  providers: [SpendRequestsService],
})
export class SpendRequestsModule {}
