import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudModule } from '../cloud/cloud.module.js';
import { EditorDay } from './entities/editor-day.entity.js';
import { SeatTag } from './entities/seat-tag.entity.js';
import { SeatReporter } from './services/seat-reporter.service.js';
import { SeatsService } from './services/seats.service.js';

/**
 * Seats (contracts/plans-and-billing.md, "Counting editors"): who edited or started a run in each
 * workspace each UTC day, reported to Otterflo Cloud every minute (SeatReporter), which counts a
 * payer's active editors from them.
 */
@Module({
  imports: [TypeOrmModule.forFeature([EditorDay, SeatTag]), CloudModule],
  providers: [SeatsService, SeatReporter],
  exports: [SeatsService, SeatReporter],
})
export class SeatsModule {}
