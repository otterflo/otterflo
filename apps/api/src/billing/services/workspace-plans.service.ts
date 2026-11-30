import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { CloudEventsService } from '../../cloud/services/cloud-events.service.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { type Billing, type Feature, FEATURE_NAMES, hostedBillingPath, type PlanRef, type PlanStatus, readBillingUpdated, readPlanRef } from '../lib/billing-wire.js';

/** `GET /v1/workspaces/:id/plan` (contracts/product-api.md, "A workspace's plan and features"). */
export interface WorkspacePlanView {
  plan: PlanRef | null;
  status: PlanStatus | null;
  /** Whether the plan's features gate anything here: hosted only (self-hosted servers get Business features with the `ee/` license). */
  gated: boolean;
  manageUrl: string | null;
}

/** The answer a route that needs a Business feature gives a plan without it. */
export function planFeatureRefusal(feature: Feature): AppError {
  return new AppError('forbidden', `${FEATURE_NAMES[feature]} comes with the Business plan.`, 403, { reason: 'plan_feature', feature });
}

/** Whether a plan view lets a feature through: always where nothing is gated, else only a plan that has it. */
export function featureAllowed(view: Pick<WorkspacePlanView, 'plan' | 'gated'>, feature: Feature): boolean {
  return !view.gated || (view.plan?.features.includes(feature) ?? false);
}

/**
 * Each workspace's plan and its Business features (contracts/plans-and-billing.md, "What the
 * product is told"). Hosted: the workspace's own plan, kept from `billing.updated` (or asked of the
 * cloud the first time), and its features gate routes (`requireFeature`). A self-hosted server: its
 * account's plan from the link, shown, never gating: Business features there come with the `ee/`
 * license (decided 2026-11-30). A server without a link: no plan, nothing taken away.
 */
@Injectable()
export class WorkspacePlansService implements OnModuleInit {
  private readonly logger = new Logger(WorkspacePlansService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectEnv() private readonly env: Env,
    private readonly cloud: CloudService,
    private readonly events: CloudEventsService,
    private readonly access: WorkspaceAccessService,
  ) {}

  onModuleInit(): void {
    this.events.on('billing.updated', async (event) => {
      if (this.cloud.mode !== 'hosted') return;
      const update = readBillingUpdated({ ...event.data, workspaceId: event.data.workspaceId ?? event.workspaceId });
      if (!update) {
        this.logger.warn(`billing.updated ${event.id} isn't what the contract says: left out.`);
        return;
      }
      await this.keep(update.workspaceId, update.plan, update.status);
    });
  }

  /** `GET /v1/workspaces/:id/plan`, for members. */
  async planFor(actor: Actor, workspaceId: string): Promise<WorkspacePlanView> {
    const membership = await this.access.membership(actor, workspaceId);
    return this.view(membership.workspace.id, actor.userId, membership.workspace.slug);
  }

  /** 403 `plan_feature` where the workspace's plan gates the feature and lacks it. */
  async requireFeature(actor: Actor, workspaceId: string, feature: Feature): Promise<void> {
    const view = await this.planFor(actor, workspaceId);
    if (!featureAllowed(view, feature)) throw planFeatureRefusal(feature);
  }

  async view(workspaceId: string, viewerId: string, slug?: string): Promise<WorkspacePlanView> {
    if (this.cloud.mode === 'hosted') {
      let kept = await this.kept(workspaceId);
      if (!kept) kept = await this.fetch(workspaceId, viewerId);
      return { plan: kept?.plan ?? null, status: kept?.status ?? null, gated: true, manageUrl: this.hostedBillingUrl(slug ?? (await this.slugOf(workspaceId))) };
    }
    if (this.cloud.mode === 'self_hosted' && (await this.cloud.credentials())) {
      const row = await this.cloud.link();
      const plan = row?.plan_name ? readPlanRef({ id: row.plan_id ?? undefined, name: row.plan_name, features: row.plan_features ?? [] }) : null;
      return { plan, status: null, gated: false, manageUrl: `${this.env.OTTERFLO_CLOUD_WEB_URL.replace(/\/+$/, '')}/account/billing` };
    }
    return { plan: null, status: null, gated: false, manageUrl: null };
  }

  /** Settings › Billing's own address, where Checkout and the portal come back to. */
  hostedBillingUrl(slug: string): string {
    return `${this.env.WEB_URL.replace(/\/+$/, '')}/w/${encodeURIComponent(slug)}/settings/billing`;
  }

  /** Keeps what the cloud says about a workspace's plan (`billing.updated`, or a billing read). */
  async keep(workspaceId: string, plan: PlanRef, status: PlanStatus | null): Promise<void> {
    await this.db.query(
      `INSERT INTO "workspace_plans" ("workspace_id", "plan_id", "plan_name", "features", "status", "updated_at")
       SELECT $1, $2, $3, $4, $5, now() WHERE EXISTS (SELECT 1 FROM "workspaces" WHERE "id" = $1)
       ON CONFLICT ("workspace_id") DO UPDATE SET "plan_id" = EXCLUDED."plan_id", "plan_name" = EXCLUDED."plan_name", "features" = EXCLUDED."features",
         "status" = EXCLUDED."status", "updated_at" = now()`,
      [workspaceId, plan.id, plan.name, JSON.stringify(plan.features), status],
    );
  }

  /** Keeps the plan a billing read showed. */
  async keepFromBilling(workspaceId: string, billing: Billing): Promise<void> {
    const plan = readPlanRef({ id: billing.plan?.id, name: billing.plan?.name, features: billing.features });
    if (plan) await this.keep(workspaceId, plan, billing.plan?.status ?? null);
  }

  private async kept(workspaceId: string): Promise<{ plan: PlanRef; status: PlanStatus | null } | null> {
    const rows: Array<{ plan_id: string; plan_name: string; features: string[]; status: PlanStatus | null }> = await this.db.query(
      `SELECT "plan_id", "plan_name", "features", "status" FROM "workspace_plans" WHERE "workspace_id" = $1`,
      [workspaceId],
    );
    const row = rows[0];
    const plan = row ? readPlanRef({ id: row.plan_id, name: row.plan_name, features: row.features }) : null;
    return plan ? { plan, status: row!.status } : null;
  }

  /** The first time a hosted workspace's plan is asked: from the cloud. Unknown while the cloud can't say. */
  private async fetch(workspaceId: string, viewerId: string): Promise<{ plan: PlanRef; status: PlanStatus | null } | null> {
    try {
      const { body } = await this.cloud.client.request<Billing>({ method: 'GET', path: hostedBillingPath(workspaceId), query: { userId: viewerId }, workspaceId });
      await this.keepFromBilling(workspaceId, body);
      return this.kept(workspaceId);
    } catch (error) {
      this.logger.warn(`The plan of workspace ${workspaceId} couldn't be read from Otterflo Cloud: ${String(error)}`);
      return null;
    }
  }

  private async slugOf(workspaceId: string): Promise<string> {
    const rows: Array<{ slug: string }> = await this.db.query(`SELECT "slug" FROM "workspaces" WHERE "id" = $1`, [workspaceId]);
    return rows[0]?.slug ?? workspaceId;
  }
}
