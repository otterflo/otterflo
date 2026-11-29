import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudModule } from '../cloud/cloud.module.js';
import { SandboxTimeInternalController } from './controllers/sandbox-time-internal.controller.js';
import { SandboxTimeLimit } from './entities/sandbox-time-limit.entity.js';
import { SandboxUsageRecord } from './entities/sandbox-usage-record.entity.js';
import { SandboxTimeService } from './services/sandbox-time.service.js';

/**
 * Otterflo's sandbox time (contracts/run-locations.md, "Otterflo's sandboxes", stream 10): the
 * runners' usage records, billing's `usage.limit` for `sandboxes`, the check at the door, and the
 * sums run usage and Usage show. Placement (RunLocationsModule) reads its state.
 */
@Module({
  imports: [TypeOrmModule.forFeature([SandboxUsageRecord, SandboxTimeLimit]), CloudModule],
  controllers: [SandboxTimeInternalController],
  providers: [SandboxTimeService],
  exports: [SandboxTimeService],
})
export class SandboxTimeModule {}
