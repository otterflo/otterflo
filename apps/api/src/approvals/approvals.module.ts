import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AboutKindsModule } from '../chats/about-kinds.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { ToolRulesModule } from '../tool-rules/tool-rules.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ApprovalsController } from './controllers/approvals.controller.js';
import { ApprovalAboutsService } from './services/approval-abouts.service.js';
import { ApprovalsService } from './services/approvals.service.js';
import { PluginDecisions } from './services/plugin-decisions.service.js';
import { DecisionHooks } from './services/decision-hooks.service.js';
import { Approval } from './entities/approval.entity.js';

/** Approval cards for tool calls under Ask. The run-events consumer creates them; people answer them here. */
@Module({
  imports: [TypeOrmModule.forFeature([Approval]), WorkspacesModule, ToolRulesModule, RunsModule, AboutKindsModule, SharingModule],
  controllers: [ApprovalsController],
  // ApprovalAboutsService: messages about a card (contracts/product-api.md, "What a message is about").
  providers: [ApprovalsService, PluginDecisions, DecisionHooks, ApprovalAboutsService],
  // The plugins module sets PluginDecisions' hooks (contracts/plugins.md, "Approval cards for writes"), the decision
  // cards module DecisionHooks' (contracts/agent-swarms.md, "Asking the person"). In flight lists cards with ApprovalsService.
  exports: [PluginDecisions, DecisionHooks, ApprovalsService],
})
export class ApprovalsModule {}
