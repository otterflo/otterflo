import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudModule } from '../cloud/cloud.module.js';
import { MailModule } from '../mail/mail.module.js';
import { FeedbackController } from './controllers/feedback.controller.js';
import { Feedback } from './entities/feedback.entity.js';
import { FeedbackService } from './services/feedback.service.js';

/**
 * Feedback, bug reports and support requests from the Help menu on hosted Otterflo (contracts/product-api.md,
 * "Feedback (hosted)"): a private table and an email to the deployment's inbox. CloudModule says whether this server
 * is hosted.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Feedback]), CloudModule, MailModule],
  controllers: [FeedbackController],
  providers: [FeedbackService],
  exports: [FeedbackService],
})
export class FeedbackModule {}
