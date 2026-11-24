import { Module } from '@nestjs/common';
import { RunnersModule } from '../runners/runners.module.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { ChatMessage } from '../chats/entities/chat-message.entity.js';
import { Chat } from '../chats/entities/chat.entity.js';
import { RunsModule } from '../runs/runs.module.js';
import { SearchIndexModule } from '../search/search-index.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { User } from '../users/entities/user.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AutomationInboxController } from './controllers/automation-inbox.controller.js';
import { AutomationsController } from './controllers/automations.controller.js';
import { HooksController } from './controllers/hooks.controller.js';
import { WorkspaceAutomationsController } from './controllers/workspace-automations.controller.js';
import { AutomationFiring } from './entities/automation-firing.entity.js';
import { AutomationNoticeDone } from './entities/automation-notice-done.entity.js';
import { AutomationNotice } from './entities/automation-notice.entity.js';
import { AutomationPending } from './entities/automation-pending.entity.js';
import { Automation } from './entities/automation.entity.js';
import { AutomationEventsConsumer } from './services/automation-events.consumer.js';
import { AutomationEventsService } from './services/automation-events.service.js';
import { AutomationFiringService } from './services/automation-firing.service.js';
import { AutomationFoldersService } from './services/automation-folders.service.js';
import { AutomationHooksService } from './services/automation-hooks.service.js';
import { AutomationNoticesService } from './services/automation-notices.service.js';
import { AutomationSchedulerService } from './services/automation-scheduler.service.js';
import { AutomationToolsService } from './services/automation-tools.service.js';
import { AutomationsService } from './services/automations.service.js';

/**
 * Automations (contracts/automations.md): runs that start by themselves, on a schedule, a change
 * in a folder or a task, or a webhook, acting for their owner. Runs start through RunsModule
 * (chat runs) and TaskRunsService (task runs); task changes come from the task index
 * (TaskChangeHooks), file changes from `otterflo:changes` (group `api-automations`). The MCP
 * server uses AutomationToolsService.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Automation, AutomationFiring, AutomationPending, AutomationNotice, AutomationNoticeDone, Chat, ChatMessage, User]),
    WorkspacesModule,
    AgentSettingsModule,
    RunsModule,
    // Runs on a remote runner: checked when an automation names one (contracts/remote-runners.md).
    RunnersModule,
    TasksModule,
    SearchIndexModule,
  ],
  controllers: [WorkspaceAutomationsController, AutomationsController, HooksController, AutomationInboxController],
  providers: [
    AutomationsService,
    AutomationFoldersService,
    AutomationNoticesService,
    AutomationFiringService,
    AutomationEventsService,
    AutomationEventsConsumer,
    AutomationSchedulerService,
    AutomationHooksService,
    AutomationToolsService,
  ],
  exports: [AutomationToolsService],
})
export class AutomationsModule {}
