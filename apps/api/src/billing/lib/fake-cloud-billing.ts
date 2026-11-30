// Otterflo Cloud's billing for hosted workspaces in memory, mounted on the fake cloud
// (`OTTERFLO_CLOUD=fake`; refused in production): `/v1/billing/plans` and `/v1/billing/workspaces/
// :workspaceId/…` as "The B1/B2 contract" says (contracts/plans-and-billing.md), with `STRIPE=fake`'s
// behavior: Checkout completes before it answers, the portal comes straight back. Plan changes send
// `billing.updated`. Active editors come from the seat records the fake stored. No call to Stripe or
// anything else, ever. Framework-free.
import { randomUUID } from 'node:crypto';
import type { FakeAnswer, FakeCloud, FakeRequest } from '../../cloud/lib/fake-cloud.js';
import { FakeError } from '../../cloud/lib/fake-cloud.js';
import { HOSTED_INSTANCE_ID } from '../../cloud/lib/cloud-wire.js';
import type { Billing, CreditEntry, Feature, Interval, Invoice, Mode, PaidPlan, PlanId, PlanOffer, Plans, PlanStatus } from './billing-wire.js';
import { FEATURES, PLANS_PATH } from './billing-wire.js';

type Json = Record<string, unknown>;

/** Decimal, as the cloud's catalog counts storage. */
const GB = 1_000_000_000;
const TB = 1000 * GB;
const HOUR = 3600;
const RANK: Record<string, number> = { free: 0, pro: 1, team: 2, business: 3, enterprise: 4 };
const MONTHLY_CENTS: Record<PaidPlan, number> = { pro: 1400, team: 3200, business: 4900 };
const ANNUAL_MONTHS = 10;
const BLOCK_CENTS = 2500;
const MAX_BLOCKS = 40;

/** The plans as the cloud's catalog has them (allowances per editor; Free per person). */
export const FAKE_PLAN_OFFERS: PlanOffer[] = [
  { id: 'free', name: 'Free', prices: { month: 0, year: 0 }, allowances: { modelsMicros: 250_000, sandboxSeconds: HOUR, storageBytes: 2 * GB }, features: [] },
  { id: 'pro', name: 'Pro', prices: { month: 1400, year: 14000 }, allowances: { modelsMicros: 3_000_000, sandboxSeconds: 15 * HOUR, storageBytes: 1 * TB }, features: [] },
  { id: 'team', name: 'Team', prices: { month: 3200, year: 32000 }, allowances: { modelsMicros: 5_000_000, sandboxSeconds: 15 * HOUR, storageBytes: 2 * TB }, features: [] },
  { id: 'business', name: 'Business', prices: { month: 4900, year: 49000 }, allowances: { modelsMicros: 5_000_000, sandboxSeconds: 15 * HOUR, storageBytes: 5 * TB }, features: [...FEATURES] },
  { id: 'enterprise', name: 'Enterprise', prices: null, allowances: null, features: [...FEATURES] },
];
const offer = (id: string): PlanOffer => FAKE_PLAN_OFFERS.find((plan) => plan.id === id) ?? FAKE_PLAN_OFFERS[0]!;

/** A hosted workspace's billing in the fake. */
export interface FakeWorkspaceBilling {
  plan: PlanId;
  interval: Interval | null;
  status: PlanStatus;
  seats: number;
  committedSeats: number | null;
  periodStart: Date;
  periodEnd: Date;
  scheduledChange: { plan: PlanId; interval: Interval | null; at: string } | null;
  paymentFailedAt: string | null;
  customer: boolean;
  card: Billing['card'];
  billingEmail: string | null;
  balanceMicros: number;
  autoTopUp: { on: boolean; offReason: 'declined' | 'daily_limit' | null };
  ledger: CreditEntry[];
  invoices: Invoice[];
  /** What the payer used this period, in the contract's units (tests set it). */
  used: { modelsMicros: number; sandboxSeconds: number; storageBytes: number };
}

const startOfMonth = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const addPeriod = (start: Date, interval: Interval | null) => new Date(Date.UTC(start.getUTCFullYear() + (interval === 'year' ? 1 : 0), start.getUTCMonth() + (interval === 'year' ? 0 : 1), start.getUTCDate()));

export class FakeCloudBilling {
  /** The deployment's `CONNECT_PLAN`: tests switch it to `alpha`. */
  mode: Mode = 'billing';
  /** The next card payment is declined, with this message. */
  declineNext: string | null = null;
  readonly workspaces = new Map<string, FakeWorkspaceBilling>();
  private readonly topUps = new Map<string, { status: number; body: unknown }>();

  constructor(
    private readonly cloud: FakeCloud,
    /** The distinct editors a workspace's seat records name since a day (FakeCloudSeats). */
    private readonly editors: (workspaceId: string, since: string) => string[] = () => [],
  ) {}

  attach(): void {
    this.cloud.mount(['/v1/billing'], (request) => this.handle(request), { service: null, workspace: false });
  }

  reset(): void {
    this.mode = 'billing';
    this.declineNext = null;
    this.workspaces.clear();
    this.topUps.clear();
  }

  /** A workspace's billing, made on Free the first time it's asked. */
  of(workspaceId: string): FakeWorkspaceBilling {
    let billing = this.workspaces.get(workspaceId);
    if (!billing) {
      const periodStart = startOfMonth();
      billing = {
        plan: 'free',
        interval: null,
        status: 'free',
        seats: 1,
        committedSeats: null,
        periodStart,
        periodEnd: addPeriod(periodStart, 'month'),
        scheduledChange: null,
        paymentFailedAt: null,
        customer: false,
        card: null,
        billingEmail: null,
        balanceMicros: 0,
        autoTopUp: { on: false, offReason: null },
        ledger: [],
        invoices: [],
        used: { modelsMicros: 0, sandboxSeconds: 0, storageBytes: 0 },
      };
      this.workspaces.set(workspaceId, billing);
    }
    return billing;
  }

  /** Test helper: a workspace on a plan, as if Checkout had run (no event). */
  setPlan(workspaceId: string, plan: PlanId, input: { interval?: Interval; card?: boolean; balanceMicros?: number } = {}): FakeWorkspaceBilling {
    const billing = this.of(workspaceId);
    billing.plan = plan;
    billing.interval = plan === 'free' ? null : (input.interval ?? 'month');
    billing.status = plan === 'free' ? 'free' : plan === 'enterprise' ? 'manual' : 'active';
    if (input.card ?? plan !== 'free') this.saveCard(billing, 'alex@acme.example');
    if (input.balanceMicros !== undefined) billing.balanceMicros = input.balanceMicros;
    return billing;
  }

  /** Test helper: `billing.updated`, as the cloud sends it when a workspace's plan, status or features change. */
  announce(workspaceId: string): void {
    const billing = this.of(workspaceId);
    const plan = offer(billing.plan);
    this.cloud.emit(HOSTED_INSTANCE_ID, 'billing.updated', workspaceId, {
      workspaceId,
      plan: { id: plan.id, name: plan.name, features: plan.features },
      status: billing.status,
    });
  }

  private async handle(request: FakeRequest): Promise<FakeAnswer | null> {
    // Hosted's service token only: any other caller gets 404 (the contract's "Who calls what").
    if (request.instance.kind !== 'hosted') throw new FakeError(404, 'not_found', 'Nothing here.');
    if (request.path === PLANS_PATH && request.method === 'GET') return { status: 200, body: this.plans() };
    const match = /^\/v1\/billing\/workspaces\/([0-9a-f-]{36})(\/.*)?$/i.exec(request.path);
    if (!match) return null;
    const workspaceId = match[1]!.toLowerCase();
    const rest = match[2] ?? '';
    if (!request.instance.workspaces.has(workspaceId)) {
      throw new FakeError(404, 'not_found', 'This workspace isn’t registered with Otterflo Cloud.', { workspace: 'not_registered' });
    }
    const method = request.method;
    if (rest === '' && method === 'GET') {
      const userId = request.query.get('userId');
      if (!userId) throw new FakeError(400, 'invalid', 'userId: the viewer is required.');
      return { status: 200, body: this.view(workspaceId, userId) };
    }
    if (rest === '/checkout' && method === 'POST') return this.checkout(workspaceId, request.body);
    if (rest === '/plan' && method === 'PUT') return this.changePlan(workspaceId, request.body, String(request.query.get('userId') ?? ''));
    if (rest === '/portal' && method === 'POST') return this.portal(workspaceId, request.body);
    if (rest === '/credit/top-ups' && method === 'POST') return this.topUp(workspaceId, request.body, request.headers['idempotency-key'] ?? null);
    if (rest === '/credit/auto-top-up' && method === 'PUT') return this.autoTopUp(workspaceId, request.body);
    if (rest === '/credit/ledger' && method === 'GET') return this.ledger(workspaceId, request.query);
    if (rest === '/invoices' && method === 'GET') return this.invoices(workspaceId, request.query);
    throw new FakeError(404, 'not_found', 'Nothing here.');
  }

  plans(): Plans {
    return {
      mode: this.mode,
      plans: FAKE_PLAN_OFFERS,
      credit: { blockCents: BLOCK_CENTS, maxBlocks: MAX_BLOCKS, autoTopUp: { belowCents: 500, maxPerDay: 4 } },
      overage: { sandboxCentsPerHour: 20, storageCentsPer500Gb: 2500 },
    };
  }

  /** `GET {billing}?userId=`: on Free the payer is the viewer, and the allowances theirs. */
  view(workspaceId: string, userId: string): Billing {
    const billing = this.of(workspaceId);
    const plan = this.mode === 'billing' ? offer(billing.plan) : null;
    const activeEditors = this.editors(workspaceId, billing.periodStart.toISOString().slice(0, 10)).length;
    const seats = billing.plan === 'free' ? 1 : Math.max(billing.seats, billing.committedSeats ?? 1, activeEditors, 1);
    const pool = (perEditor: number | undefined) => (perEditor === undefined ? null : billing.plan === 'free' ? perEditor : perEditor * seats);
    const free = billing.plan === 'free' && this.mode === 'billing';
    return {
      mode: this.mode,
      payer: free ? { kind: 'hosted_person', id: userId } : { kind: 'hosted_workspace', id: workspaceId },
      plan: {
        id: plan ? plan.id : this.mode === 'alpha' ? 'alpha' : 'development',
        name: plan ? plan.name : this.mode === 'alpha' ? 'Alpha' : 'Development',
        interval: plan ? billing.interval : null,
        status: plan ? billing.status : 'free',
        seats,
        committedSeats: billing.committedSeats,
        activeEditors,
        periodStart: billing.periodStart.toISOString(),
        periodEnd: billing.periodEnd.toISOString(),
        scheduledChange: billing.scheduledChange,
        paymentFailedAt: billing.paymentFailedAt,
      },
      features: plan ? plan.features : [],
      allowances: {
        models: { usedMicros: billing.used.modelsMicros, limitMicros: this.mode === 'development' ? null : this.mode === 'alpha' ? 10_000_000 : pool(plan?.allowances?.modelsMicros) },
        sandboxes: { usedSeconds: billing.used.sandboxSeconds, limitSeconds: this.mode === 'development' ? null : this.mode === 'alpha' ? 20 * HOUR : pool(plan?.allowances?.sandboxSeconds) },
        storage: { usedBytes: billing.used.storageBytes, limitBytes: this.mode === 'development' ? null : this.mode === 'alpha' ? 2 * GB : (plan?.allowances?.storageBytes ?? null) },
      },
      credit: { balanceMicros: billing.balanceMicros, canBuy: this.mode === 'billing' && billing.plan !== 'free', autoTopUp: billing.autoTopUp },
      card: billing.card,
      billingEmail: billing.billingEmail,
    };
  }

  private checkout(workspaceId: string, body: Json): FakeAnswer {
    const billing = this.of(workspaceId);
    const returnUrl = typeof body.returnUrl === 'string' && /^https?:\/\//.test(body.returnUrl) ? body.returnUrl : null;
    if (!returnUrl) throw new FakeError(400, 'invalid', 'returnUrl: an https address.');
    const buyer = (body.buyer ?? {}) as Json;
    if (typeof buyer.userId !== 'string' || !buyer.userId) throw new FakeError(400, 'invalid', 'buyer.userId: hosted names the buyer.');
    if (this.mode !== 'billing') throw conflict('billing_off', 'Plans and credit open at launch.');
    if (billing.plan === 'enterprise') throw conflict('enterprise', 'This workspace’s plan is set by contract.');
    const session = `cs_fake_${randomUUID()}`;
    if (body.kind === 'subscription') {
      const plan = body.plan;
      const interval = body.interval;
      if (plan !== 'pro' && plan !== 'team' && plan !== 'business') throw new FakeError(400, 'invalid', 'plan: pro, team or business.');
      if (interval !== 'month' && interval !== 'year') throw new FakeError(400, 'invalid', 'interval: month or year.');
      if (typeof body.email !== 'string' || !body.email.includes('@')) throw new FakeError(400, 'invalid', 'email: the billing email.');
      if (billing.plan !== 'free') throw conflict('has_subscription', 'This workspace has a plan: change it instead.');
      const seats = typeof body.seats === 'number' && Number.isInteger(body.seats) && body.seats > 0 ? body.seats : null;
      // Completes at once, as `STRIPE=fake` does: the webhook's work, then back.
      billing.plan = plan;
      billing.interval = interval;
      billing.status = 'active';
      billing.periodStart = new Date();
      billing.periodEnd = addPeriod(billing.periodStart, interval);
      billing.committedSeats = interval === 'year' ? (seats ?? 1) : null;
      billing.seats = Math.max(1, billing.committedSeats ?? 1);
      this.saveCard(billing, body.email);
      this.invoice(billing, MONTHLY_CENTS[plan] * billing.seats * (interval === 'year' ? ANNUAL_MONTHS : 1));
      this.announce(workspaceId);
    } else if (body.kind === 'credit') {
      const blocks = body.blocks;
      if (typeof blocks !== 'number' || !Number.isInteger(blocks) || blocks < 1 || blocks > MAX_BLOCKS) throw new FakeError(400, 'invalid', `blocks: 1 to ${MAX_BLOCKS}.`);
      if (billing.plan === 'free') throw conflict('free_cannot_buy_credit', 'Free can’t buy credit. Upgrade to Pro for more.');
      if (typeof body.email === 'string') this.saveCard(billing, body.email);
      this.credit(billing, blocks * BLOCK_CENTS * 10_000, 'top_up');
    } else {
      throw new FakeError(400, 'invalid', 'kind: subscription or credit.');
    }
    const url = new URL(returnUrl);
    url.searchParams.set('checkout', 'success');
    url.searchParams.set('session', session);
    return { status: 201, body: { id: session, url: url.toString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString() } };
  }

  private changePlan(workspaceId: string, body: Json, userId: string): FakeAnswer {
    const billing = this.of(workspaceId);
    const plan = body.plan;
    const interval = (body.interval ?? null) as Interval | null;
    if (plan !== 'free' && plan !== 'pro' && plan !== 'team' && plan !== 'business') throw new FakeError(400, 'invalid', 'plan: free, pro, team or business.');
    if (plan !== 'free' && interval !== 'month' && interval !== 'year') throw new FakeError(400, 'invalid', 'interval: month or year.');
    if (this.mode !== 'billing') throw conflict('billing_off', 'Plans and credit open at launch.');
    if (billing.plan === 'enterprise') throw conflict('enterprise', 'This workspace’s plan is set by contract.');
    if (billing.plan === 'free') {
      if (plan === 'free') return { status: 200, body: this.view(workspaceId, userId) };
      throw conflict('no_subscription', 'Start a plan with Checkout.');
    }
    const same = plan === billing.plan && interval === billing.interval;
    const higher = RANK[plan]! > RANK[billing.plan]! && !(billing.interval === 'year' && interval === 'month');
    if (same) {
      billing.scheduledChange = null;
    } else if (higher || (plan === billing.plan && billing.interval === 'month' && interval === 'year')) {
      billing.plan = plan;
      billing.interval = interval;
      billing.scheduledChange = null;
      this.announce(workspaceId);
    } else {
      billing.scheduledChange = { plan, interval: plan === 'free' ? null : interval, at: billing.periodEnd.toISOString() };
    }
    return { status: 200, body: this.view(workspaceId, userId) };
  }

  private portal(workspaceId: string, body: Json): FakeAnswer {
    const billing = this.of(workspaceId);
    if (!billing.customer) throw conflict('no_customer', 'There’s no card or invoice to manage yet.');
    const url = new URL(typeof body.returnUrl === 'string' ? body.returnUrl : 'https://app.otterflo.example/');
    url.searchParams.set('portal', 'fake');
    return { status: 201, body: { url: url.toString() } };
  }

  private topUp(workspaceId: string, body: Json, idempotencyKey: string | null): FakeAnswer {
    if (!idempotencyKey) throw new FakeError(400, 'invalid', 'Send an Idempotency-Key.');
    const kept = this.topUps.get(`${workspaceId}:${idempotencyKey}`);
    if (kept) return kept;
    const billing = this.of(workspaceId);
    const blocks = body.blocks;
    if (typeof blocks !== 'number' || !Number.isInteger(blocks) || blocks < 1 || blocks > MAX_BLOCKS) throw new FakeError(400, 'invalid', `blocks: 1 to ${MAX_BLOCKS}.`);
    if (this.mode !== 'billing') throw conflict('billing_off', 'Plans and credit open at launch.');
    if (billing.plan === 'free') throw conflict('free_cannot_buy_credit', 'Free can’t buy credit. Upgrade to Pro for more.');
    if (!billing.card) throw conflict('no_card', 'Add a card first.');
    if (this.declineNext) {
      const message = this.declineNext;
      this.declineNext = null;
      throw new FakeError(402, 'payment_failed', message, { message });
    }
    const entry = this.credit(billing, blocks * BLOCK_CENTS * 10_000, 'top_up');
    const answer = { status: 201, body: { entry, credit: this.view(workspaceId, 'unused').credit } };
    this.topUps.set(`${workspaceId}:${idempotencyKey}`, answer);
    return answer;
  }

  private autoTopUp(workspaceId: string, body: Json): FakeAnswer {
    const billing = this.of(workspaceId);
    if (typeof body.on !== 'boolean') throw new FakeError(400, 'invalid', 'on: true or false.');
    if (billing.plan === 'free') throw conflict('free_cannot_buy_credit', 'Free can’t buy credit. Upgrade to Pro for more.');
    if (body.on && !billing.card) throw conflict('no_card', 'Add a card first.');
    billing.autoTopUp = { on: body.on, offReason: null };
    return { status: 200, body: this.view(workspaceId, 'unused') };
  }

  private ledger(workspaceId: string, query: URLSearchParams): FakeAnswer {
    const billing = this.of(workspaceId);
    const limit = Math.min(Math.max(Number(query.get('limit') ?? 50) || 50, 1), 100);
    const entries = [...billing.ledger].reverse();
    const before = query.get('before');
    const from = before ? entries.findIndex((entry) => entry.id === before) + 1 : 0;
    const page = entries.slice(from, from + limit);
    return { status: 200, body: { entries: page, next: from + limit < entries.length ? (page.at(-1)?.id ?? null) : null } };
  }

  private invoices(workspaceId: string, query: URLSearchParams): FakeAnswer {
    const billing = this.of(workspaceId);
    const limit = Math.min(Math.max(Number(query.get('limit') ?? 24) || 24, 1), 100);
    return { status: 200, body: { invoices: [...billing.invoices].reverse().slice(0, limit) } };
  }

  private saveCard(billing: FakeWorkspaceBilling, email: string): void {
    billing.customer = true;
    billing.card ??= { brand: 'visa', last4: '4242', expMonth: 12, expYear: new Date().getUTCFullYear() + 3 };
    billing.billingEmail ??= email;
  }

  private credit(billing: FakeWorkspaceBilling, amountMicros: number, reason: CreditEntry['reason']): CreditEntry {
    const entry: CreditEntry = { id: `cle_${randomUUID()}`, amountMicros, reason, note: null, at: new Date().toISOString() };
    billing.ledger.push(entry);
    billing.balanceMicros += amountMicros;
    this.invoice(billing, Math.round(amountMicros / 10_000));
    return entry;
  }

  private invoice(billing: FakeWorkspaceBilling, totalCents: number): void {
    const id = `in_fake_${randomUUID()}`;
    billing.invoices.push({
      id,
      number: `ACME-${String(billing.invoices.length + 1).padStart(4, '0')}`,
      status: 'paid',
      totalCents,
      currency: 'usd',
      periodStart: billing.periodStart.toISOString(),
      periodEnd: billing.periodEnd.toISOString(),
      hostedUrl: `https://invoice.stripe.fake/${id}`,
      pdfUrl: `https://invoice.stripe.fake/${id}.pdf`,
      createdAt: new Date().toISOString(),
    });
  }
}

const conflict = (reason: string, message: string) => new FakeError(409, 'conflict', message, { reason });

/** The plan a fake workspace has, as `billing.updated` names it. */
export function fakePlanRef(id: PlanId): { id: string; name: string; features: Feature[] } {
  const plan = offer(id);
  return { id: plan.id, name: plan.name, features: plan.features };
}
