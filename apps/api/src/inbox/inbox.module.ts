import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FileReview } from '../file-reviews/entities/file-review.entity.js';
import { Run } from '../runs/entities/run.entity.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { InboxController } from './controllers/inbox.controller.js';
import { InboxService } from './services/inbox.service.js';

/**
 * The Inbox's reviews and each person's "done" state. Pending approvals stay with the approvals
 * (GET /v1/workspaces/:id/approvals); the web app puts the two together.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Run, FileReview]), WorkspacesModule],
  controllers: [InboxController],
  providers: [InboxService],
})
export class InboxModule {}
