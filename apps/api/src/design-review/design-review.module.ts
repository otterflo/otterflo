import { Module } from '@nestjs/common';
import { CommentsModule } from '../comments/comments.module.js';
import { DesignModule } from '../design/design.module.js';
import { DesignChecksController } from './controllers/design-checks.controller.js';
import { DesignChecksService } from './services/design-checks.service.js';

/** Reviewing a design request: its checks before it is approved (contracts/design.md, "Design requests"). */
@Module({
  imports: [DesignModule, CommentsModule],
  controllers: [DesignChecksController],
  providers: [DesignChecksService],
})
export class DesignReviewModule {}
