import { Module } from '@nestjs/common';
import { AgentSettingsModule } from '../agent-settings/agent-settings.module.js';
import { DesignModule } from '../design/design.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { ToolRulesModule } from '../tool-rules/tool-rules.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { FixesController } from './controllers/fixes.controller.js';
import { FileProblemsService } from './services/file-problems.service.js';
import { FixesService } from './services/fixes.service.js';

/** Fix with agent (contracts/agent-runs.md, "Fix with agent"): the built-in agent repairs a file that reads as broken. */
@Module({
  imports: [AgentSettingsModule, DesignModule, RunsModule, TokensModule, ToolRulesModule, WorkspacesModule],
  controllers: [FixesController],
  providers: [FileProblemsService, FixesService],
})
export class FixesModule {}
