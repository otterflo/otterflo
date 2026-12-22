import { forwardRef, Module } from '@nestjs/common';
import { MemoryModule } from '../memory/memory.module.js';
import { PluginsModule } from '../plugins/plugins.module.js';
import { RunnersModule } from '../runners/runners.module.js';
import { GithubModule } from '../github/github.module.js';
import { InstructionsModule } from '../instructions/instructions.module.js';
import { RoutinesModule } from '../routines/routines.module.js';
import { ChatsModule } from '../chats/chats.module.js';
import { CommentsModule } from '../comments/comments.module.js';
import { DesignModule } from '../design/design.module.js';
import { DesignDataModule } from '../design-data/design-data.module.js';
import { DesignExportModule } from '../design-export/design-export.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SearchModule } from '../search/search.module.js';
import { SourcesModule } from '../sources/sources.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { ToolRulesModule } from '../tool-rules/tool-rules.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { WorkspaceMapModule } from '../workspace-map/workspace-map.module.js';
import { McpApprovalsService } from './services/mcp-approvals.service.js';
import { PlansModule } from '../plans/plans.module.js';
import { McpController } from './controllers/mcp.controller.js';
import { McpSessionsService } from './services/mcp-sessions.service.js';
import { McpConnectionsService } from './services/mcp-connections.service.js';
import { AgentFilesModule } from '../agent-files/agent-files.module.js';
import { RunCallCache } from './services/run-call-cache.service.js';
import { RunScopeService } from './services/run-scope.service.js';
import { SwarmsModule } from '../swarms/swarms.module.js';
import { DecisionCardsModule } from '../decision-cards/decision-cards.module.js';
import { SkillsModule } from '../skills/skills.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { WebToolsModule } from '../web-tools/web-tools.module.js';
import { LookupsModule } from '../lookups/lookups.module.js';
import { ImagesModule } from '../images/images.module.js';

/**
 * The MCP server at /mcp, with agent runs' rules applied to their calls (RunsModule), and task
 * runs kept to their task's team (TasksModule). A run's rules, team and storage access are kept
 * for a few seconds between its calls (RunCallCache); rule changes (ToolRulesModule) apply at once.
 */
@Module({
  imports: [WorkspacesModule, TokensModule, TasksModule, RunsModule, ToolRulesModule, SearchModule, SourcesModule, RoutinesModule, ChatsModule, RunnersModule, CommentsModule, DesignModule, DesignDataModule, DesignExportModule, WorkspaceMapModule, forwardRef(() => GithubModule), DocumentsModule, forwardRef(() => PluginsModule), forwardRef(() => InstructionsModule), forwardRef(() => AgentFilesModule), SwarmsModule, forwardRef(() => DecisionCardsModule), forwardRef(() => PlansModule), MemoryModule, forwardRef(() => SkillsModule), SharingModule, WebToolsModule, LookupsModule, ImagesModule],
  controllers: [McpController],
  // McpConnectionsService: OAuth access tokens (contracts/agents-anywhere.md, "Tokens"); approvals publish on AgentFilesModule's MeEventsHub.
  providers: [McpSessionsService, McpApprovalsService, McpConnectionsService, RunScopeService, RunCallCache],
  // The plugins module holds write cards' calls with McpApprovalsService (contracts/plugins.md, "Waiting actions").
  exports: [McpApprovalsService],
})
export class McpModule {}
