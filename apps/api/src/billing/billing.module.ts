import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudModule } from '../cloud/cloud.module.js';
import { CloudService } from '../cloud/services/cloud.service.js';
import { SeatReporter } from '../seats/services/seat-reporter.service.js';
import { SeatsModule } from '../seats/seats.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { BillingController } from './controllers/billing.controller.js';
import { WorkspacePlan } from './entities/workspace-plan.entity.js';
import { PlanFeatureGuard } from './guards/plan-feature.guard.js';
import { FakeCloudBilling } from './lib/fake-cloud-billing.js';
import { BillingService } from './services/billing.service.js';
import { WorkspacePlansService } from './services/workspace-plans.service.js';

/**
 * Billing (contracts/plans-and-billing.md, stream B2): a hosted workspace's Settings › Billing through
 * Otterflo Cloud, each workspace's plan and Business features (`@RequireFeature`), and, with
 * `OTTERFLO_CLOUD=fake`, the cloud's billing in memory.
 */
@Module({
  imports: [TypeOrmModule.forFeature([WorkspacePlan]), CloudModule, WorkspacesModule, SeatsModule],
  controllers: [BillingController],
  providers: [BillingService, WorkspacePlansService, PlanFeatureGuard, { provide: FakeCloudBilling, inject: [CloudService, SeatReporter], useFactory: fakeBilling }],
  exports: [WorkspacePlansService, PlanFeatureGuard, FakeCloudBilling],
})
export class BillingModule {}

/** The fake cloud's billing, mounted when the cloud is the fake; null otherwise. */
function fakeBilling(cloud: CloudService, seats: SeatReporter): FakeCloudBilling | null {
  if (!cloud.fake) return null;
  const fake = new FakeCloudBilling(cloud.fake, (workspaceId, since) => seats.fake?.editors(workspaceId, since) ?? []);
  fake.attach();
  return fake;
}
