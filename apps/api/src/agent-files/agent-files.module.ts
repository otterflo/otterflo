import { Global, Module } from '@nestjs/common';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { PluginsModule } from '../plugins/plugins.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SecretsModule } from '../secrets/secrets.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { ToolRulesModule } from '../tool-rules/tool-rules.module.js';
import { WorkspaceMapModule } from '../workspace-map/workspace-map.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AgentFilesController } from './controllers/agent-files.controller.js';
import { MeEventsController } from './controllers/me-events.controller.js';
import { AccessFactsService } from './services/access-facts.service.js';
import { AgentFileSections } from './services/agent-file-sections.service.js';
import { AgentFilesNotifier } from './services/agent-files-notifier.service.js';
import { AgentFilesService } from './services/agent-files.service.js';
import { InstructionLayers } from './services/instruction-layers.service.js';
import { MemoryLayers } from './services/memory-layers.service.js';
import { MeEventsHub } from './services/me-events.hub.js';

/**
 * The generated files (contracts/agents-anywhere.md, "The generated files"): a person's AGENTS.md
 * and CLAUDE.md over REST (`GET /v1/workspaces/:id/agent-files`), a run's in its context
 * (`agentFiles`, through RunContextParts), and keeping them current: the notifier every module
 * calls after a change that alters someone's files, and `GET /v1/me/events` for the desktop app.
 * Global, so those modules reach the notifier without importing this one (it imports several of
 * them). The instructions module fills InstructionLayers; the memory module MemoryLayers; the skills module sets its AgentFileSections.
 */
@Global()
@Module({
  imports: [WorkspacesModule, SharingModule, WorkspaceMapModule, RunsModule, TasksModule, ToolRulesModule, AgentSettingsModule, PluginsModule, SecretsModule],
  controllers: [AgentFilesController, MeEventsController],
  providers: [MeEventsHub, AgentFilesNotifier, InstructionLayers, MemoryLayers, AgentFileSections, AccessFactsService, AgentFilesService],
  // MeEventsHub: agent connections and approvals publish their events for the app there too.
  exports: [AgentFilesNotifier, MeEventsHub, InstructionLayers, MemoryLayers, AgentFileSections],
})
export class AgentFilesModule {}
