import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RunsModule } from '../runs/runs.module.js';
import { ToolRulesModule } from '../tool-rules/tool-rules.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ApprovalsController } from './controllers/approvals.controller.js';
import { ApprovalsService } from './services/approvals.service.js';
import { Approval } from './entities/approval.entity.js';

/** Approval cards for tool calls under Ask. The run-events consumer creates them; people answer them here. */
@Module({
  imports: [TypeOrmModule.forFeature([Approval]), WorkspacesModule, ToolRulesModule, RunsModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService],
})
export class ApprovalsModule {}
