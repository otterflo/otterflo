import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudModule } from '../cloud/cloud.module.js';
import { FileReview } from '../file-reviews/entities/file-review.entity.js';
import { Run } from '../runs/entities/run.entity.js';
import { SharingModule } from '../sharing/sharing.module.js';
import { SourcesModule } from '../sources/sources.module.js';
import { SpendModule } from '../spend/spend.module.js';
import { WorkspaceAddressesModule } from '../workspace-addresses/workspace-addresses.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AccessRequestsInboxController } from './controllers/access-requests.controller.js';
import { BudgetNoticesInboxController } from './controllers/budget-notices.controller.js';
import { CloudLimitsInboxController } from './controllers/cloud-limits.controller.js';
import { InboxController } from './controllers/inbox.controller.js';
import { JoinRequestsInboxController } from './controllers/join-requests.controller.js';
import { NewColumnsInboxController } from './controllers/new-columns.controller.js';
import { InboxService } from './services/inbox.service.js';

/**
 * The Inbox's reviews and each person's "done" state. Pending approvals stay with the approvals
 * (GET /v1/workspaces/:id/approvals); the web app puts the two together.
 */
@Module({
  // SharingModule: requests for access to chats, the `access_request` and `access_denied` items.
  // SpendModule: budgets' `budget_warning` and `budget_spent` items.
  // WorkspaceAddressesModule: requests to join the workspace, the `join_request` items.
  // SourcesModule: databases' new columns, the `new_columns` items.
  // CloudModule: Otterflo Cloud's plan limits, the `cloud_limit` items.
  imports: [TypeOrmModule.forFeature([Run, FileReview]), WorkspacesModule, SharingModule, SpendModule, WorkspaceAddressesModule, SourcesModule, CloudModule],
  controllers: [InboxController, AccessRequestsInboxController, BudgetNoticesInboxController, JoinRequestsInboxController, NewColumnsInboxController, CloudLimitsInboxController],
  providers: [InboxService],
})
export class InboxModule {}
