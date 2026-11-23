import { Module } from '@nestjs/common';
import { RunsModule } from '../runs/runs.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { McpApprovalsService } from './services/mcp-approvals.service.js';
import { McpController } from './controllers/mcp.controller.js';
import { McpSessionsService } from './services/mcp-sessions.service.js';
import { RunScopeService } from './services/run-scope.service.js';

/**
 * The MCP server at /mcp, with agent runs' rules applied to their calls (RunsModule), and task
 * runs kept to their task's team (TasksModule).
 */
@Module({
  imports: [WorkspacesModule, TokensModule, TasksModule, RunsModule],
  controllers: [McpController],
  providers: [McpSessionsService, McpApprovalsService, RunScopeService],
})
export class McpModule {}
