import { Module } from '@nestjs/common';
import { CloudModule } from '../cloud/cloud.module.js';
import { RunnersModule } from '../runners/runners.module.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { ChatMessage } from '../chats/entities/chat-message.entity.js';
import { Chat } from '../chats/entities/chat.entity.js';
import { RunLocationsModule } from '../run-locations/run-locations.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SearchIndexModule } from '../search/search-index.module.js';
import { SwarmsModule } from '../swarms/swarms.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { User } from '../users/entities/user.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { RoutineInboxController } from './controllers/routine-inbox.controller.js';
import { RoutinesController } from './controllers/routines.controller.js';
import { HooksController } from './controllers/hooks.controller.js';
import { FakePluginEventsController } from './controllers/fake-plugin-events.controller.js';
import { WorkspaceRoutinesController } from './controllers/workspace-routines.controller.js';
import { RoutineFiring } from './entities/routine-firing.entity.js';
import { RoutineNoticeDone } from './entities/routine-notice-done.entity.js';
import { RoutineNotice } from './entities/routine-notice.entity.js';
import { RoutinePending } from './entities/routine-pending.entity.js';
import { RoutinePluginPending } from './entities/routine-plugin-pending.entity.js';
import { RoutineResult } from './entities/routine-result.entity.js';
import { Routine } from './entities/routine.entity.js';
import { RoutineChangesService } from './services/routine-changes.service.js';
import { RoutineEventsConsumer } from './services/routine-events.consumer.js';
import { RoutineEventsService } from './services/routine-events.service.js';
import { RoutineFiringService } from './services/routine-firing.service.js';
import { RoutineFoldersService } from './services/routine-folders.service.js';
import { RoutineGithubService } from './services/routine-github.service.js';
import { RoutineHooksService } from './services/routine-hooks.service.js';
import { RoutineCopiesService } from './services/routine-copies.service.js';
import { RoutineLaneRunsService } from './services/routine-lane-runs.service.js';
import { RoutineLanesService } from './services/routine-lanes.service.js';
import { RoutineNoticesService } from './services/routine-notices.service.js';
import { RoutinePluginEventsService } from './services/routine-plugin-events.service.js';
import { RoutinePluginsService } from './services/routine-plugins.service.js';
import { RoutineListeningService } from './services/routine-listening.service.js';
import { RoutineSchedulerService } from './services/routine-scheduler.service.js';
import { RoutineToolsService } from './services/routine-tools.service.js';
import { RoutinesService } from './services/routines.service.js';

/**
 * Routines (contracts/routines.md): runs that start by themselves, on a schedule, a change
 * in a folder or a task, or a webhook, acting for their owner. Runs start through RunsModule
 * (chat runs) and TaskRunsService (task runs); task changes come from the task index
 * (TaskChangeHooks), file changes from `otterflo:changes` (group `api-routines`), plugin events
 * from Otterflo Cloud's events reader (`provider.event`). The MCP server uses RoutineToolsService.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Routine, RoutineFiring, RoutinePending, RoutinePluginPending, RoutineNotice, RoutineNoticeDone, RoutineResult, Chat, ChatMessage, User]),
    WorkspacesModule,
    AgentSettingsModule,
    RunsModule,
    // Runs on a remote runner: checked when a routine names one (contracts/remote-runners.md).
    RunnersModule,
    // `auto`: the workspace's otterfloStarts (contracts/run-locations.md).
    RunLocationsModule,
    TasksModule,
    TokensModule,
    SearchIndexModule,
    // Plugin triggers: Otterflo Cloud's events reader. App accounts and the connect service come
    // from PluginsModule through the module ref (RoutinePluginsService): importing it here would
    // close a loop of modules through the MCP server and GitHub.
    CloudModule,
    // The agents a routine's runs start: its `limits.maxHelpers` for the supervisor (RoutineHelperLimits).
    SwarmsModule,
  ],
  controllers: [WorkspaceRoutinesController, RoutinesController, HooksController, RoutineInboxController, FakePluginEventsController],
  providers: [
    RoutinesService,
    RoutineFoldersService,
    RoutineNoticesService,
    RoutineFiringService,
    RoutineEventsService,
    RoutineEventsConsumer,
    RoutineChangesService,
    RoutineSchedulerService,
    RoutineHooksService,
    RoutineToolsService,
    RoutineGithubService,
    RoutinePluginsService,
    RoutinePluginEventsService,
    RoutineListeningService,
    RoutineLanesService,
    RoutineLaneRunsService,
    RoutineCopiesService,
  ],
  // RoutineGithubService: the GitHub module's comments and failed checks fire GitHub triggers.
  exports: [RoutineToolsService, RoutineGithubService],
})
export class RoutinesModule {}
