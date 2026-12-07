import { Module } from '@nestjs/common';
import { MoveCarryService } from './services/move-carry.service.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { MachinesModule } from '../machines/machines.module.js';
import { RunLocationsModule } from '../run-locations/run-locations.module.js';
import { RunnersModule } from '../runners/runners.module.js';
import { Run } from '../runs/entities/run.entity.js';
import { RunsModule } from '../runs/runs.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { SandboxTimeModule } from '../sandbox-time/sandbox-time.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { RunHelpersController } from './controllers/run-helpers.controller.js';
import { SwarmTurnsInternalController, SwarmTurnsRemoteController } from './controllers/swarm-turns.controller.js';
import { SwarmsController } from './controllers/swarms.controller.js';
import { SwarmHelper } from './entities/swarm-helper.entity.js';
import { SwarmMessage } from './entities/swarm-message.entity.js';
import { Swarm } from './entities/swarm.entity.js';
import { SwarmEstimateService } from './services/swarm-estimate.service.js';
import { PlanHelpersService } from './services/plan-helpers.service.js';
import { ReportPostsService } from './services/report-posts.service.js';
import { HelperRepoResults, RoutineHelperLimits } from './services/swarm-seams.js';
import { SwarmSweepService } from './services/swarm-sweep.service.js';
import { SwarmTurnsService } from './services/swarm-turns.service.js';
import { SwarmViewsService } from './services/swarm-views.service.js';
import { SwarmsService } from './services/swarms.service.js';
import { TurnCards } from './services/turn-cards.js';
import { HelperToolsService } from './services/helper-tools.service.js';
import { StandingLeadsService } from './services/standing-leads.service.js';
import { ChatPlan } from './entities/chat-plan.entity.js';
import { ChatsModule } from '../chats/chats.module.js';
import { MyFilesModule } from '../my-files/my-files.module.js';

/**
 * Runs that start runs (contracts/agent-swarms.md): a lead starts helpers, each an ordinary task run
 * started through TaskRunsService, and the API supervises them from its database: their swarm, the
 * lead's park and wake, the sweep and the stop cascades. Screens say "agents"; code, the API and
 * the agents' tools say "helper". Other modules use SwarmsService (the MCP tools, spend, privacy,
 * GitHub) and SwarmTurnsService (the runner protocol); the routines module sets RoutineHelperLimits,
 * and the GitHub module HelperRepoResults. PlanHelpersService checks helpers on a person's own plan.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Swarm, SwarmHelper, SwarmMessage, Run, ChatPlan]),
    RunsModule,
    TasksModule,
    AgentSettingsModule,
    WorkspacesModule,
    RunLocationsModule,
    SandboxTimeModule,
    TokensModule,
    StorageModule,
    // The remote runner's `turn-ended` takes the run's lease; a plan helper's Mac (PlanHelpersService).
    RunnersModule,
    // A plan helper's cloud machine (PlanHelpersService).
    MachinesModule,
    // A lead run's pool is on its ledger row: reserved slices, and what a park gives back (contracts/spend.md).
    SpendModule,
    // A chat lead's start is checked against what its chat used (HelperShareCheckService), and a report in a
    // chat lead's chat hides by what its agent used (HelperUsesService, for ReportPostsService).
    SharingModule,
    // Standing leads in the chat list.
    ChatsModule,
    // A standing lead's plan file is in its person's My files (contracts/agent-swarms.md, "A lead that stays").
    MyFilesModule,
  ],
  controllers: [RunHelpersController, SwarmsController, SwarmTurnsInternalController, SwarmTurnsRemoteController],
  providers: [
    MoveCarryService,
    SwarmsService,
    SwarmTurnsService,
    SwarmSweepService,
    SwarmEstimateService,
    SwarmViewsService,
    RoutineHelperLimits,
    HelperRepoResults,
    PlanHelpersService,
    TurnCards,
    // The MCP tools (stream SW2): the helper tools and their gate, and a standing lead's plan file and chat state.
    HelperToolsService,
    StandingLeadsService,
    // Reports as posts: a chat lead's agents report in its chat (contracts/agent-swarms.md, "A lead that stays").
    ReportPostsService,
  ],
  exports: [MoveCarryService, SwarmsService, SwarmTurnsService, RoutineHelperLimits, HelperRepoResults, TurnCards, HelperToolsService, StandingLeadsService, SwarmViewsService],
})
export class SwarmsModule {}
