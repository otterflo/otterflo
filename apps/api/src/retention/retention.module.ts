import { Module } from '@nestjs/common';
import { RetentionService } from './services/retention.service.js';

/**
 * Data retention (contracts/product-api.md, "Data retention"): the daily sweep that deletes ended
 * sign-in sessions after 90 days and company lookups' personal details after 30.
 */
@Module({
  providers: [RetentionService],
  exports: [RetentionService],
})
export class RetentionModule {}
