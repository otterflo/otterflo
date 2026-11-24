import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FileReview } from '../file-reviews/entities/file-review.entity.js';
import { Run } from '../runs/entities/run.entity.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AccessRequestsInboxController } from './controllers/access-requests.controller.js';
import { BudgetNoticesInboxController } from './controllers/budget-notices.controller.js';
import { InboxController } from './controllers/inbox.controller.js';
import { InboxService } from './services/inbox.service.js';

/**
 * The Inbox's reviews and each person's "done" state. Pending approvals stay with the approvals
 * (GET /v1/workspaces/:id/approvals); the web app puts the two together.
 */
@Module({
  // SharingModule: requests for access to chats, the `access_request` and `access_denied` items.
  // SpendModule: budgets' `budget_warning` and `budget_spent` items.
  imports: [TypeOrmModule.forFeature([Run, FileReview]), WorkspacesModule, SharingModule, SpendModule],
  controllers: [InboxController, AccessRequestsInboxController, BudgetNoticesInboxController],
  providers: [InboxService],
})
export class InboxModule {}
