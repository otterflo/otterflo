import { Injectable, Logger } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { fetchTransport } from '../../cloud/lib/cloud-transport.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import type { Resolve } from '../../model-providers/lib/private-endpoints.js';
import { cloudLookupBackend, type LookupBackend, ownLookupBackend } from '../../lookups/lib/lookup-client.js';
import { LookupSpendService } from '../../lookups/services/lookup-spend.service.js';
import { LedgerService } from '../../spend/services/ledger.service.js';
import { FakeCloudWeb, type FakeCloudWebSeed, fakeWebResolve } from '../lib/fake-cloud-web.js';
import { RefusedCalls } from '../lib/refused-calls.js';
import { resolveAll } from '../lib/web-address.js';
import { cloudWebBackend, ownWebBackend, type WebBackend } from '../lib/web-client.js';
import type { WebToolset } from '../lib/web-tools.js';
import { createWebToolset, type WebSpend } from '../lib/web-toolset.js';

/** Who the tools act for: a run's person in its run, or a connected agent's or a key's owner. */
export interface WebCaller {
  workspaceId: string;
  userId: string;
  /** The run, for a run token's calls: its own limit and budgets are charged. Null outside a run. */
  runId: (() => Promise<string>) | null;
  /** The agent hung up: a call in flight stops. */
  signal?: AbortSignal;
}

/**
 * The web tools' side of the server (contracts/web-tools.md): which web service serves it (a
 * service of the server's own, else Otterflo Cloud's while the link has `models` on, else none,
 * and then the tools aren't listed), and each caller's toolset, priced in the budgets. The
 * deployment's credentials stay here: no token reaches a runner, a sandbox or an agent.
 */
@Injectable()
export class WebToolsService {
  private readonly logger = new Logger(WebToolsService.name);
  /** The fake web service, when `OTTERFLO_CLOUD=fake`: tests read its calls. */
  readonly fake: FakeCloudWeb | null;
  private readonly resolve: Resolve;
  private readonly own: WebBackend | null;
  private readonly cloudBackend: WebBackend;
  private readonly ownLookups: LookupBackend | null;
  private readonly cloudLookups: LookupBackend;
  /** Each person's refused calls in a workspace (lib/refused-calls.ts): many refusals turn their next calls away at once. */
  readonly refused = new RefusedCalls();

  constructor(
    private readonly cloud: CloudService,
    private readonly ledger: LedgerService,
    private readonly lookupSpend: LookupSpendService,
    @InjectEnv() private readonly env: Env,
  ) {
    if (cloud.fake) {
      this.fake = new FakeCloudWeb(cloud.fake, (cloud.seed().cloud?.web ?? {}) as FakeCloudWebSeed);
      this.fake.attach();
    } else {
      this.fake = null;
    }
    // With the fake, `*.example` names resolve as the fake web means them, so the address checks run offline.
    this.resolve = cloud.fake ? fakeWebResolve(resolveAll) : resolveAll;
    const own = env.WEB_SERVICE_URL && env.WEB_SERVICE_TOKEN ? { baseUrl: env.WEB_SERVICE_URL, token: env.WEB_SERVICE_TOKEN, transport: fetchTransport } : null;
    this.own = own ? ownWebBackend(own) : null;
    this.cloudBackend = cloudWebBackend(cloud.client);
    // The lookup service is the web service's (contracts/lookups.md, "Which lookup service"): the same choice, credentials and transport.
    this.ownLookups = own ? ownLookupBackend(own) : null;
    this.cloudLookups = cloudLookupBackend(cloud.client);
  }

  /**
   * The web service that serves this server now, or null: the server's own (WEB_SERVICE_URL), else
   * Otterflo Cloud's on hosted Otterflo and on a server linked with `models` on and approved. A
   * used-up allowance or a cloud out of reach keeps the tools listed: their calls say why.
   */
  async backend(): Promise<WebBackend | null> {
    if (this.own) return this.own;
    if (this.cloud.mode === 'off') return null;
    const block = await this.cloud.block('models');
    return block === null || block === 'plan_limit' || block === 'cloud_unreachable' ? this.cloudBackend : null;
  }

  /** The lookup service that serves this server now, or null: chosen as the web service is (`backend`). */
  async lookupBackend(): Promise<LookupBackend | null> {
    const web = await this.backend();
    if (!web) return null;
    return web.kind === 'own' ? this.ownLookups : this.cloudLookups;
  }

  /** Whether web_search and web_fetch are listed on this server now. */
  async listed(): Promise<boolean> {
    return (await this.backend()) !== null;
  }

  /** The tools for one caller, on `backend` (from `backend()`, read once for the request). */
  for(caller: WebCaller, backend: WebBackend): WebToolset {
    const spend: WebSpend = {
      hold: async (tool, cents) => {
        const runId = caller.runId ? await caller.runId() : null;
        // The web tools count toward the lookups' monthly cap and the Search & SEO numbers (contracts/lookups.md, "Spend and the cap").
        const teamId = await this.lookupSpend.teamOfRun(runId);
        const usage = { workspaceId: caller.workspaceId, lookup: tool, teamId };
        const capMonth = await this.lookupSpend.hold({ ...usage, holdCents: cents });
        // A run on its person's own plan pays for its model, not for the web: its web calls still count.
        const charge = { runId, workspaceId: caller.workspaceId, userId: caller.userId, teamId: null, ownPlanToo: true };
        let month: string;
        try {
          month = await this.ledger.pluginHold({ ...charge, cents });
        } catch (error) {
          await this.lookupSpend.settle({ ...usage, month: capMonth, heldCents: cents, spentCents: 0, answered: false }).catch(() => undefined);
          throw error;
        }
        return {
          settle: async (answered) => {
            await this.lookupSpend
              .settle({ ...usage, month: capMonth, heldCents: cents, spentCents: answered ? cents : 0, answered })
              .catch((error: unknown) => this.logger.warn(`A ${tool} call's lookup usage wasn't settled: ${error instanceof Error ? error.message : String(error)}`));
            await this.ledger.pluginSettle({ ...charge, month, heldCents: cents, spentCents: answered ? cents : 0 });
          },
        };
      },
    };
    const key = `${caller.workspaceId}:${caller.userId}`;
    return createWebToolset({
      backend,
      refusals: { over: () => this.refused.over(key), note: () => this.refused.note(key) },
      workspaceId: caller.workspaceId,
      userId: caller.userId,
      // Only hosted Otterflo names its person, and only to its own cloud.
      hosted: this.cloud.mode === 'hosted' && backend.kind === 'cloud',
      prices: { searchCents: this.env.WEB_SEARCH_PRICE_CENTS, fetchCents: this.env.WEB_FETCH_PRICE_CENTS },
      spend,
      resolve: this.resolve,
      signal: caller.signal,
      onProblem: (message) => this.logger.warn(message),
    });
  }
}
