import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { McpModule } from '../mcp/mcp.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { ToolRulesModule } from '../tool-rules/tool-rules.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { InstructionsInboxController } from './controllers/instructions-inbox.controller.js';
import { InstructionsController } from './controllers/instructions.controller.js';
import { AgentInstruction } from './entities/agent-instruction.entity.js';
import { InstructionRequest } from './entities/instruction-request.entity.js';
import { InstructionRequestsService } from './services/instruction-requests.service.js';
import { InstructionToolsService } from './services/instruction-tools.service.js';
import { InstructionsService } from './services/instructions.service.js';

/**
 * Agent instructions (contracts/agents-anywhere.md, "Instructions"): the workspace's, each team's
 * (its folder's AGENTS.md) and each person's own, their versions, agents' requests that owners and
 * admins answer in the Inbox, and get_instructions and update_instructions for the MCP server
 * (InstructionToolsService). It fills the generated files' InstructionLayers. The MCP server holds
 * an owner's or admin's own card with McpApprovalsService.
 */
@Module({
  imports: [TypeOrmModule.forFeature([AgentInstruction, InstructionRequest]), WorkspacesModule, TokensModule, RunsModule, ToolRulesModule, forwardRef(() => McpModule)],
  controllers: [InstructionsController, InstructionsInboxController],
  providers: [InstructionsService, InstructionRequestsService, InstructionToolsService],
  exports: [InstructionToolsService],
})
export class InstructionsModule {}
