import { Module } from '@nestjs/common';
import { IncludedSpend } from './entities/included-spend.entity.js';
import { IncludedSpendDaily } from './entities/included-spend-daily.entity.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity.js';
import { SandboxTimeModule } from '../sandbox-time/sandbox-time.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { BudgetsController } from './controllers/budgets.controller.js';
import { ModelPricesController } from './controllers/model-prices.controller.js';
import { UsageController } from './controllers/usage.controller.js';
import { BudgetNoticeDone } from './entities/budget-notice-done.entity.js';
import { BudgetNotice } from './entities/budget-notice.entity.js';
import { ModelPrice } from './entities/model-price.entity.js';
import { RunSpend } from './entities/run-spend.entity.js';
import { SpendBudget } from './entities/spend-budget.entity.js';
import { SpendTotal } from './entities/spend-total.entity.js';
import { BudgetNoticesService } from './services/budget-notices.service.js';
import { BudgetsService } from './services/budgets.service.js';
import { LedgerService } from './services/ledger.service.js';
import { ModelPricesService } from './services/model-prices.service.js';
import { UsageService } from './services/usage.service.js';

/**
 * Spend controls (contracts/spend.md): monthly budgets, the ledger that lends runs money in
 * slices and settles them, model prices, usage, and the budgets' Inbox items. Runs use
 * LedgerService when they start, borrow and end; the Inbox lists BudgetNoticesService's items.
 */
@Module({
  imports: [TypeOrmModule.forFeature([SpendBudget, SpendTotal, RunSpend, BudgetNotice, BudgetNoticeDone, ModelPrice, User, IncludedSpend, IncludedSpendDaily]), WorkspacesModule, SandboxTimeModule],
  controllers: [BudgetsController, UsageController, ModelPricesController],
  providers: [LedgerService, BudgetsService, UsageService, BudgetNoticesService, ModelPricesService],
  exports: [LedgerService, BudgetNoticesService, ModelPricesService, BudgetsService],
})
export class SpendModule {}
