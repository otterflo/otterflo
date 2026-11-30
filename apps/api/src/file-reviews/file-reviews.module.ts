import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TokensModule } from '../tokens/tokens.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { FileReview } from './entities/file-review.entity.js';
import { FileReviewsController } from './controllers/file-reviews.controller.js';
import { FileReviewsService } from './services/file-reviews.service.js';
import { SeatsModule } from '../seats/seats.module.js';

/** Keep and Rewind, recorded per person and file. */
@Module({
  imports: [TypeOrmModule.forFeature([FileReview]), WorkspacesModule, TokensModule, SeatsModule],
  controllers: [FileReviewsController],
  providers: [FileReviewsService],
})
export class FileReviewsModule {}
