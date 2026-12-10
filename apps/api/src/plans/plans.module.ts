import { forwardRef, Module } from '@nestjs/common';
import { McpModule } from '../mcp/mcp.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { PlansService } from './services/plans.service.js';

/**
 * Plan first (contracts/agent-runs.md, "Plan first"): `propose_plan` for runs, its plan card held
 * as a call under Ask, and the switch to the run's mode once its person approves the plan. The
 * plan card's answers go through the approvals route (ApprovalsService).
 */
@Module({
  imports: [forwardRef(() => McpModule), RunsModule],
  providers: [PlansService],
  exports: [PlansService],
})
export class PlansModule {}
