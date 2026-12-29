import { Module } from '@nestjs/common';
import { MachinesModule } from '../machines/machines.module.js';
import { RunLocationsModule } from '../run-locations/run-locations.module.js';
import { SandboxTimeModule } from '../sandbox-time/sandbox-time.module.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { User } from '../users/entities/user.entity.js';
import { ChatMessage } from '../chats/entities/chat-message.entity.js';
import { Chat } from '../chats/entities/chat.entity.js';
import { ModelProvidersModule } from '../model-providers/model-providers.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { ToolRulesModule } from '../tool-rules/tool-rules.module.js';
import { Workspace } from '../workspaces/entities/workspace.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { RunEvent } from './entities/run-event.entity.js';
import { RunStorageScope } from './entities/run-storage-scope.entity.js';
import { Run } from './entities/run.entity.js';
import { RunChangesService } from './services/run-changes.service.js';
import { RunEventsConsumer } from './services/run-events.consumer.js';
import { RunEventsHub } from './services/run-events.hub.js';
import { RunHoldsService } from './services/run-holds.service.js';
import { RunHooks } from './services/run-hooks.js';
import { RunSweeps } from './services/run-sweeps.js';
import { RunCascades } from './services/run-cascades.js';
import { RunFields } from './services/run-fields.js';
import { RunEventListeners } from './services/run-event-listeners.js';
import { RunStepHooks } from './services/run-step-hooks.js';
import { WaitingRuns } from './services/waiting-runs.js';
import { RunStreamsService } from './services/run-streams.service.js';
import { RunContextParts } from './services/run-context-parts.js';
import { CheckFixes } from './services/check-fixes.js';
import { RunsInternalController } from './controllers/runs-internal.controller.js';
import { RemoteEventMasks } from './services/remote-event-masks.js';
import { RunsRemoteController } from './controllers/runs-remote.controller.js';
import { RunnersModule } from '../runners/runners.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { RunsController } from './controllers/runs.controller.js';
import { RemoteRunEventsService } from './services/remote-run-events.service.js';
import { RunSpendService } from './services/run-spend.service.js';
import { RunCloudModelsService } from './services/run-cloud-models.service.js';
import { RunStorageService } from './services/run-storage.service.js';
import { DeletedTaskRuns } from './services/deleted-task-runs.js';
import { RunsService } from './services/runs.service.js';
import { TaskRunsController, WorkspaceTaskRunsController } from './controllers/task-runs.controller.js';
import { TaskRunsService } from './services/task-runs.service.js';
import { WorkspaceRunsController } from './controllers/workspace-runs.controller.js';
import { ActiveRunsService } from './services/active-runs.service.js';
import { RunRoutingService } from './services/run-routing.service.js';
import { WorkspaceMapModule } from '../workspace-map/workspace-map.module.js';
import { SeatsModule } from '../seats/seats.module.js';
import { AboutKindsModule } from '../chats/about-kinds.module.js';
import { RunAboutsService } from './services/run-abouts.service.js';
import { RunPeopleWordsService } from './services/run-people-words.service.js';

/**
 * Agent runs (contracts/agent-runs.md): the Run and its events, the runner protocol's streams,
 * the context endpoint for the runner, and server-sent events for clients. Other modules start
 * runs with RunsService.start() and hear about ended runs with RunsService.onRunEnded().
 * Task runs (POST /v1/tasks/:taskId/runs) are here too: they move tasks through TasksService.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Run, RunEvent, RunStorageScope, Chat, ChatMessage, User, Workspace]),
    WorkspacesModule,
    TokensModule,
    ToolRulesModule,
    ModelProvidersModule,
    AgentSettingsModule,
    // Task runs, and who can see a task's runs.
    TasksModule,
    // Who reads a chat run, and the folders its parts used (contracts/chat-sharing.md).
    SharingModule,
    // Budgets, role caps' checks, slices and settling a run's spend (contracts/spend.md).
    SpendModule,
    // Remote runners: runs sent to one, its guards, and the checks at start (contracts/remote-runners.md).
    RunnersModule,
    // The inline workspace map in a run's context (contracts/workspace-map.md).
    WorkspaceMapModule,
    // The session whose sandbox each run works in (contracts/agent-runs.md, "Sessions").
    SessionsModule,
    // Placing runs: `auto`, `cloud`, and where each run went (contracts/run-locations.md).
    RunLocationsModule,
    // Run usage's Otterflo sandbox time (contracts/run-locations.md, "What people see").
    SandboxTimeModule,
    // A person's cloud machine: Claude Code on their own Claude plan (contracts/agent-runs.md, "Which runs").
    MachinesModule,
    // Editors for billing's seats (contracts/plans-and-billing.md, "Counting editors").
    SeatsModule,
    // What its messages are about, by the rules of the modules that own each kind (contracts/product-api.md, "What a message is about").
    AboutKindsModule,
  ],
  controllers: [RunsController, RunsInternalController, RunsRemoteController, TaskRunsController, WorkspaceTaskRunsController, WorkspaceRunsController],
  providers: [
    // A remote runner's events masked again with the secrets sent to its run (the secrets module sets it).
    RemoteEventMasks,
    RunsService,
    RunStreamsService,
    RunHooks,
    // WORKSPACE_SANDBOX_LIMIT: runs past a workspace's limit wait, held, for a place.
    RunHoldsService,
    RunEventsHub,
    RunEventsConsumer,
    TaskRunsService,
    RunChangesService,
    RunSpendService,
    // Otterflo Cloud model tokens end with their runs (contracts/cloud-services.md, "Models").
    RunCloudModelsService,
    // Runs' storage tokens (contracts/access-token.md, "Run tokens").
    RunStorageService,
    RemoteRunEventsService,
    RunContextParts,
    CheckFixes,
    // The runs at work a person can open: the web app's Running list.
    ActiveRunsService,
    // Seams for runs that start runs (contracts/agent-swarms.md): the swarms module's sweep, stop cascade and Run fields.
    RunSweeps,
    RunCascades,
    RunFields,
    RunEventListeners,
    // The skills module hears a step as it starts (contracts/skills.md, '"Used skill" steps').
    RunStepHooks,
    WaitingRuns,
    // A task's file deleted stops the runs going on it, a lead's agents with it (contracts/agent-swarms.md, "Stopping").
    DeletedTaskRuns,
    // Auto's routing tables and their credentials (contracts/model-routing.md).
    RunRoutingService,
    // What its messages are about, as its agent reads it (contracts/agent-runs.md, "What a message is about").
    RunAboutsService,
    // And what people wrote to each other before them (contracts/agent-runs.md, "Messages for people only").
    RunPeopleWordsService,
  ],
  // TaskRunsService: routines start task runs (contracts/routines.md). RunContextParts: the GitHub module adds `repos` to contexts.
  // CheckFixes: the GitHub module checks "Fix the failing check" claims (contracts/github.md).
  // RunStorageService: the plugins module keeps a task run to its team's accounts (contracts/plugins.md, "Task runs").
  // RunSweeps, RunCascades, RunFields: the swarms module sweeps, stops a lead's helpers with it, and fills in a Run's swarm fields.
  // RunEventListeners: the swarms module hears its helpers' events. WaitingRuns: the chats module wakes a waiting lead with a message.
  exports: [
    RemoteEventMasks,
    RunsService,
    // In flight lists the runs at work as the Running list does (contracts/agent-swarms.md, "In flight").
    ActiveRunsService,
    RunStreamsService,
    TaskRunsService,
    RunContextParts,
    CheckFixes,
    RunStorageService,
    RunSweeps,
    RunCascades,
    RunFields,
    RunEventListeners,
    RunStepHooks,
    WaitingRuns,
    // Review all counts a run's changes its run-ended hook hasn't counted yet (contracts/agent-swarms.md).
    RunChangesService,
  ],
})
export class RunsModule {}
