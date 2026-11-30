import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError, conflict, forbidden, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import type { CloudRequest } from '../../cloud/lib/cloud-client.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { AutoTopUpDto, BillingCheckoutDto, ChangeBillingPlanDto, CreditLedgerQueryDto, CreditTopUpDto, InvoicesQueryDto } from '../dto/billing.dto.js';
import { type Billing, BILLING_CONFLICTS, type CreditEntry, hostedBillingPath, type Invoice, type Plans, PLANS_PATH } from '../lib/billing-wire.js';
import { WorkspacePlansService } from './workspace-plans.service.js';

/** `GET /v1/workspaces/:id/billing`: the contract's Billing, and whether the caller may change it. */
export type WorkspaceBilling = Billing & { canManage: boolean };

export const OWNERS_ONLY = "Only the workspace's owners can change its plan or buy credit.";
const UNREACHABLE = "Otterflo Cloud can't be reached right now, so billing can't be shown or changed. Try again in a minute.";

/**
 * A hosted workspace's billing (contracts/product-api.md, "Billing (hosted)"): Settings › Billing's
 * routes, asked of Otterflo Cloud with hosted's service token (contracts/plans-and-billing.md, "The
 * B1/B2 contract"). Members read; only owners change the plan, buy credit or open the portal. The
 * product never holds a Stripe key or calls Stripe. On any other server, every route is `404`.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly cloud: CloudService,
    private readonly access: WorkspaceAccessService,
    private readonly plans: WorkspacePlansService,
  ) {}

  async plansOffered(): Promise<Plans> {
    this.hostedOnly();
    return this.ask<Plans>({ method: 'GET', path: PLANS_PATH });
  }

  async get(actor: Actor, workspaceId: string): Promise<WorkspaceBilling> {
    const { id, owner } = await this.member(actor, workspaceId);
    const billing = await this.ask<Billing>({ method: 'GET', path: hostedBillingPath(id), query: { userId: actor.userId }, workspaceId: id });
    await this.plans.keepFromBilling(id, billing);
    return { ...billing, canManage: owner };
  }

  async checkout(actor: Actor, workspaceId: string, input: BillingCheckoutDto): Promise<{ id: string; url: string; expiresAt: string }> {
    const { id, slug } = await this.owner(actor, workspaceId);
    const returnUrl = this.plans.hostedBillingUrl(slug);
    let body: Record<string, unknown>;
    if (input.kind === 'subscription') {
      if (!input.plan || !input.interval) throw invalid('A subscription needs a plan (pro, team or business) and an interval (month or year).');
      body = { kind: 'subscription', plan: input.plan, interval: input.interval, ...(input.seats ? { seats: input.seats } : {}), email: actor.email, returnUrl, buyer: { userId: actor.userId } };
    } else {
      if (!input.blocks) throw invalid('Credit needs a number of blocks.');
      body = { kind: 'credit', blocks: input.blocks, email: actor.email, returnUrl, buyer: { userId: actor.userId } };
    }
    return this.ask({ method: 'POST', path: hostedBillingPath(id, '/checkout'), body, workspaceId: id, idempotencyKey: `of-billing-${randomUUID()}` });
  }

  async changePlan(actor: Actor, workspaceId: string, input: ChangeBillingPlanDto): Promise<WorkspaceBilling> {
    const { id } = await this.owner(actor, workspaceId);
    if (input.plan !== 'free' && !input.interval) throw invalid('Choose month or year.');
    const billing = await this.ask<Billing>({
      method: 'PUT',
      path: hostedBillingPath(id, '/plan'),
      query: { userId: actor.userId },
      // `interval` is left out for Free (the contract takes none there).
      body: input.plan === 'free' ? { plan: 'free' } : { plan: input.plan, interval: input.interval },
      workspaceId: id,
      idempotencyKey: `of-billing-${randomUUID()}`,
    });
    await this.plans.keepFromBilling(id, billing);
    return { ...billing, canManage: true };
  }

  async portal(actor: Actor, workspaceId: string): Promise<{ url: string }> {
    const { id, slug } = await this.owner(actor, workspaceId);
    return this.ask({ method: 'POST', path: hostedBillingPath(id, '/portal'), body: { returnUrl: this.plans.hostedBillingUrl(slug) }, workspaceId: id, idempotencyKey: `of-billing-${randomUUID()}` });
  }

  async topUp(actor: Actor, workspaceId: string, input: CreditTopUpDto, idempotencyKey: string | undefined): Promise<{ entry: CreditEntry; credit: Billing['credit'] }> {
    const { id } = await this.owner(actor, workspaceId);
    const key = idempotencyKey?.trim();
    if (!key || key.length > 200) throw invalid('Send an Idempotency-Key header with a top-up, so a retry never buys twice.');
    // One key per workspace, buyer and the browser's key, within the cloud's 255 characters.
    const scoped = `of-topup-${createHash('sha256').update(`${id}:${actor.userId}:${key}`).digest('hex').slice(0, 48)}`;
    return this.ask({ method: 'POST', path: hostedBillingPath(id, '/credit/top-ups'), body: { blocks: input.blocks }, workspaceId: id, idempotencyKey: scoped });
  }

  async autoTopUp(actor: Actor, workspaceId: string, input: AutoTopUpDto): Promise<WorkspaceBilling> {
    const { id } = await this.owner(actor, workspaceId);
    const billing = await this.ask<Billing>({ method: 'PUT', path: hostedBillingPath(id, '/credit/auto-top-up'), query: { userId: actor.userId }, body: { on: input.on }, workspaceId: id, idempotencyKey: `of-billing-${randomUUID()}` });
    return { ...billing, canManage: true };
  }

  async ledger(actor: Actor, workspaceId: string, query: CreditLedgerQueryDto): Promise<{ entries: CreditEntry[]; next: string | null }> {
    const { id } = await this.member(actor, workspaceId);
    return this.ask({ method: 'GET', path: hostedBillingPath(id, '/credit/ledger'), query: { before: query.before, limit: query.limit ?? 50 }, workspaceId: id });
  }

  async invoices(actor: Actor, workspaceId: string, query: InvoicesQueryDto): Promise<{ invoices: Invoice[] }> {
    const { id } = await this.member(actor, workspaceId);
    return this.ask({ method: 'GET', path: hostedBillingPath(id, '/invoices'), query: { limit: query.limit ?? 24 }, workspaceId: id });
  }

  // --- who may -----------------------------------------------------------------------------

  private hostedOnly(): void {
    if (this.cloud.mode !== 'hosted') throw notFound("Billing is hosted Otterflo's. A self-hosted server's plan is its Otterflo account's, on app.otterflo.com.");
  }

  private async member(actor: Actor, workspaceId: string): Promise<{ id: string; slug: string; owner: boolean }> {
    this.hostedOnly();
    const membership = await this.access.membership(actor, workspaceId);
    return { id: membership.workspace.id, slug: membership.workspace.slug, owner: membership.role === 'owner' && !actor.apiKey };
  }

  /** Owners only, signed in as themselves (approved 2026-11-30): never an admin, an API key or a run. */
  private async owner(actor: Actor, workspaceId: string): Promise<{ id: string; slug: string }> {
    const member = await this.member(actor, workspaceId);
    if (!member.owner) throw forbidden(OWNERS_ONLY);
    return member;
  }

  // --- the cloud ----------------------------------------------------------------------------

  private async ask<T>(request: CloudRequest): Promise<T> {
    try {
      return (await this.cloud.client.request<T>(request)).body;
    } catch (error) {
      throw refusalOf(error);
    }
  }
}

/** The cloud's answer as the product API's: its 409 reasons and 402 kept, everything else in the product's words. */
export function refusalOf(error: unknown): Error {
  if (!(error instanceof CloudError)) return error instanceof Error ? error : new Error(String(error));
  if (error.status === 0 || error.status >= 500) return unavailable(UNREACHABLE);
  if (error.status === 409) {
    const reason = typeof error.details?.reason === 'string' && (BILLING_CONFLICTS as readonly string[]).includes(error.details.reason) ? error.details.reason : 'conflict';
    return conflict(error.message, { reason });
  }
  if (error.status === 402) {
    const message = typeof error.details?.message === 'string' ? error.details.message : error.message;
    return new AppError('payment_failed', message, 402);
  }
  if (error.status === 400) return invalid(error.message);
  if (error.status === 404) return notFound(error.message);
  return unavailable(UNREACHABLE);
}
