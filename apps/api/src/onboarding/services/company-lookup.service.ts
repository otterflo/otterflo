import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, IsNull, MoreThan, type Repository } from 'typeorm';
import { SIGNUP_GATE } from '../../auth/lib/auth.tokens.js';
import { type SignupGate, sqlLookups } from '../../auth/lib/signup-gate.js';
import { AppError, conflict, emailUnverified, invalid, notFound, rateLimited, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { LookupDto } from '../dto/onboarding-views.dto.js';
import { CompanyProfile } from '../entities/company-profile.entity.js';
import { OnboardingLookup } from '../entities/onboarding-lookup.entity.js';
import { ENRICHMENT_PROVIDER, type EnrichmentProvider, LOOKUP_FETCH_POLICY } from '../lib/enrichment.js';
import { CHECK_IDS, type Checks, type Findings, type LookupError, type LookupErrorCode } from '../lib/onboarding-types.js';
import { emailDomain, isPublicEmailDomain } from '../lib/public-email-domains.js';
import { pendingChecks, readCompany, skipPending } from '../lib/read-company.js';
import { FetchError, type FetchPolicy, SafeFetcher } from '../lib/safe-fetch.js';
import { normalizeWebsite, type Website, WebsiteError, websiteOfDomain } from '../lib/website.js';
import { LookupRateLimitService } from './lookup-rate-limit.service.js';
import type { Viewer } from './onboarding-viewer.service.js';

/** What a site gave is reused for a day (contracts/onboarding.md, "Cache"). */
export const PROFILE_TTL_MS = 24 * 60 * 60_000;
/** A lookup still running after this reads as failed: its API instance stopped, or it hung. */
const STALE_MS = 60_000;

/** The error a lookup shows for a fetch failure. Images being too large never fail a lookup. */
function lookupError(error: unknown): LookupError {
  if (error instanceof FetchError) {
    const code: LookupErrorCode = error.code === 'too_large' ? 'refused' : error.code;
    return { code, message: error.message };
  }
  return { code: 'unreachable', message: 'The website couldn’t be read.' };
}

/** The checks of a lookup answered from the cache, from what the site gave. */
function checksOf(findings: Findings, enrichmentConfigured: boolean): Checks {
  const found = (yes: boolean) => (yes ? 'found' : 'none');
  return {
    homepage: 'found',
    name: found(!!findings.name && findings.name.source.kind !== 'domain'),
    logo: found(!!findings.logo),
    colors: found(findings.colors.length > 0),
    businessType: found(findings.businessType.value !== 'other'),
    description: found(!!findings.description),
    tools: found(findings.tools.length > 0),
    enrichment: findings.enrichment ? 'found' : enrichmentConfigured ? 'none' : 'skipped',
  };
}

/**
 * Company lookups (contracts/onboarding.md, "Company lookup"): reads a company's site in the
 * background with the safe fetcher, keeps what it found per domain for a day, and shows the
 * findings only to the signed-in person whose verified address the lookup was started for.
 */
@Injectable()
export class CompanyLookupService implements OnApplicationShutdown {
  private readonly logger = new Logger(CompanyLookupService.name);
  private readonly fetcher: SafeFetcher;
  /** Lookups running on this instance, so shutdown can wait for them. */
  private readonly running = new Set<Promise<void>>();

  constructor(
    @InjectRepository(OnboardingLookup) private readonly lookups: Repository<OnboardingLookup>,
    @InjectRepository(CompanyProfile) private readonly profiles: Repository<CompanyProfile>,
    @Inject(LOOKUP_FETCH_POLICY) policy: FetchPolicy,
    @Inject(ENRICHMENT_PROVIDER) private readonly enrichment: EnrichmentProvider | null,
    private readonly limits: LookupRateLimitService,
    @Inject(SIGNUP_GATE) private readonly gate: SignupGate,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {
    this.fetcher = new SafeFetcher(policy);
  }

  get enrichmentConfigured(): boolean {
    return this.enrichment !== null;
  }

  /**
   * Starts a lookup for an email address (signed out) or the session's (signed in), of its domain
   * or of `website`. Answers at once; the site is read in the background. `retryAfter` is told the
   * seconds to wait when the rate limit refuses it.
   */
  async start(
    input: { email?: string; website?: string },
    viewer: Viewer | null,
    clientIp: string | undefined,
    retryAfter: (seconds: number) => void,
  ): Promise<LookupDto> {
    const email = (viewer?.email ?? input.email ?? '').trim().toLowerCase();
    if (!email) throw invalid('Send the email address the lookup is for.');
    const domain = emailDomain(email);
    if (!domain) throw invalid(`${email} is not an email address.`);
    const personal = isPublicEmailDomain(domain);
    if (input.website && !personal && !viewer) throw invalid('Sign in to read another website than your email’s.');
    // Signed out on an invite-only server, only for an address that may sign up (contracts/product-api.md, "Sign-ups").
    if (!viewer && !(await this.gate.mayStart(email, sqlLookups((sql, params) => this.dataSource.query(sql, params))))) {
      throw new AppError('forbidden', this.gate.message, 403, { reason: 'invite_only' });
    }

    let website: Website | null = null;
    try {
      if (input.website) website = normalizeWebsite(input.website);
      else if (!personal) website = websiteOfDomain(domain);
    } catch (error) {
      if (error instanceof WebsiteError) throw invalid(error.message);
      throw error;
    }
    // The limit is taken before any row is written: every lookup, one waiting for a website too, counts.
    const decision = await this.limits.take(clientIp, viewer?.userId ?? email);
    if (!decision) throw unavailable('Lookups are unavailable for a moment. Try again shortly.');
    if (!decision.allowed) {
      retryAfter(decision.retryAfterSeconds);
      throw rateLimited('Too many lookups. Try again later, or fill in your company yourself.');
    }

    const base = { email, userId: viewer?.userId ?? null, clientIp: clientIp ?? null, personal };
    if (!website) {
      const saved = await this.lookups.save(this.lookups.create({ ...base, status: 'needs_website', checks: pendingChecks(), domain: null, website: null }));
      return this.view(saved, viewer);
    }

    const cached = await this.profiles.findOneBy({ domain: website.domain });
    if (cached && Date.now() - cached.fetchedAt.getTime() < PROFILE_TTL_MS) {
      const saved = await this.lookups.save(
        this.lookups.create({
          ...base,
          domain: website.domain,
          website: cached.website,
          status: 'done',
          cached: true,
          checks: checksOf(cached.findings, this.enrichmentConfigured),
          pagesRead: cached.findings.pages.length,
          finishedAt: new Date(),
        }),
      );
      return this.view(saved, viewer);
    }

    const saved = await this.lookups.save(
      this.lookups.create({ ...base, domain: website.domain, website: website.url, status: 'running', checks: pendingChecks() }),
    );
    const job = this.read(saved.id, website).finally(() => this.running.delete(job));
    this.running.add(job);
    return this.view(saved, viewer);
  }

  /** Reads the site, keeping progress on the lookup and what it found in `company_profiles`. */
  private async read(lookupId: string, website: Website): Promise<void> {
    let last = pendingChecks();
    try {
      const read = await readCompany(website, this.fetcher, {
        enrichment: this.enrichment,
        onProgress: async ({ checks, pagesRead }) => {
          last = checks;
          await this.lookups.update({ id: lookupId }, { checks, pagesRead });
        },
      });
      // The homepage as it answered: https or http, with or without www.
      const homepage = read.findings.pages[0]?.url ?? website.url;
      await this.profiles.upsert(
        {
          domain: website.domain,
          website: homepage,
          findings: read.findings,
          pages: read.pages,
          logo: read.logo?.bytes ?? null,
          logoMediaType: read.logo?.mediaType ?? null,
          fetchedAt: new Date(),
        },
        ['domain'],
      );
      await this.lookups.update({ id: lookupId }, { status: 'done', website: homepage, checks: read.checks, pagesRead: read.pagesRead, finishedAt: new Date() });
    } catch (error) {
      if (!(error instanceof FetchError)) this.logger.warn(`Lookup ${lookupId} failed: ${String(error)}`);
      await this.lookups
        .update({ id: lookupId }, { status: 'failed', error: lookupError(error), checks: skipPending(last), finishedAt: new Date() })
        .catch((saveError) => this.logger.error(`Could not save lookup ${lookupId}: ${String(saveError)}`));
    }
  }

  /**
   * A lookup as the caller may see it. Its verified owner polling it also claims it for their
   * account, so it is theirs to resume after a reload: a lookup someone else started for the same
   * address is never polled from their browser, so never becomes theirs.
   */
  async get(lookupId: string, viewer: Viewer | null): Promise<LookupDto> {
    const lookup = isUuid(lookupId) ? await this.lookups.findOneBy({ id: lookupId }) : null;
    if (!lookup) throw notFound('Lookup not found.');
    if (viewer && this.isOwner(lookup, viewer) && !lookup.userId) {
      await this.lookups.update({ id: lookup.id, userId: IsNull() }, { userId: viewer.userId });
      lookup.userId = viewer.userId;
    }
    return this.view(lookup, viewer);
  }

  /** The logo the lookup picked, for its verified owner. */
  async logo(lookupId: string, viewer: Viewer | null): Promise<{ bytes: Buffer; mediaType: string }> {
    const lookup = isUuid(lookupId) ? await this.lookups.findOneBy({ id: lookupId }) : null;
    if (!lookup || !viewer || !this.isOwner(lookup, viewer) || lookup.status !== 'done' || !lookup.domain) throw notFound('No logo.');
    const profile = await this.profiles.findOneBy({ domain: lookup.domain });
    if (!profile?.logo || !profile.logoMediaType) throw notFound('No logo.');
    return { bytes: profile.logo, mediaType: profile.logoMediaType };
  }

  /** The caller's newest lookup of the last day that made no workspace, for resuming. */
  async latestFor(viewer: Viewer): Promise<LookupDto | null> {
    if (!viewer.emailVerified) return null;
    const lookup = await this.lookups.findOne({
      where: { userId: viewer.userId, workspaceId: IsNull(), createdAt: MoreThan(new Date(Date.now() - PROFILE_TTL_MS)) },
      order: { createdAt: 'DESC' },
    });
    return lookup ? this.view(lookup, viewer) : null;
  }

  /**
   * A finished lookup the caller may apply: theirs (their verified address), unused. With what the
   * site gave, the pages' text and the logo.
   */
  async claim(lookupId: string, viewer: Viewer): Promise<{ lookup: OnboardingLookup; profile: CompanyProfile }> {
    const lookup = await this.lookups.findOneBy({ id: lookupId });
    if (!lookup || lookup.email !== viewer.email) throw notFound('Lookup not found.');
    if (!viewer.emailVerified) throw emailUnverified();
    if (lookup.status !== 'done' || !lookup.domain) throw conflict('That lookup hasn’t finished reading the site.');
    if (lookup.workspaceId) throw conflict('That lookup made a workspace already.');
    const profile = await this.profiles.findOneBy({ domain: lookup.domain });
    if (!profile) throw conflict('What that lookup found is gone. Look the site up again.');
    return { lookup, profile };
  }

  /** Marks a lookup used by the workspace it made. False when another request used it first. */
  async markUsed(lookupId: string, workspaceId: string): Promise<boolean> {
    const result = await this.lookups.update({ id: lookupId, workspaceId: IsNull() }, { workspaceId });
    return (result.affected ?? 0) > 0;
  }

  /** One of a lookup's logo candidates, fetched with the same rules. */
  async fetchImage(url: string): Promise<{ bytes: Buffer; mediaType: string }> {
    try {
      const fetched = await this.fetcher.fetch(url, 'image');
      return { bytes: fetched.body, mediaType: fetched.mediaType };
    } catch (error) {
      throw invalid(error instanceof FetchError ? error.message : 'That logo couldn’t be read.');
    }
  }

  private isOwner(lookup: OnboardingLookup, viewer: Viewer): boolean {
    return viewer.emailVerified && lookup.email === viewer.email;
  }

  private async view(lookup: OnboardingLookup, viewer: Viewer | null): Promise<LookupDto> {
    if (lookup.status === 'running' && Date.now() - lookup.createdAt.getTime() > STALE_MS) {
      const error: LookupError = { code: 'timeout', message: 'Reading the website took too long.' };
      await this.lookups.update({ id: lookup.id, status: 'running' }, { status: 'failed', error, checks: skipPending(lookup.checks), finishedAt: new Date() });
      Object.assign(lookup, { status: 'failed', error, checks: skipPending(lookup.checks), finishedAt: new Date() });
    }
    const held = !viewer || !this.isOwner(lookup, viewer);
    let findings: LookupDto['findings'] = null;
    if (!held && lookup.status === 'done' && lookup.domain) {
      const profile = await this.profiles.findOneBy({ domain: lookup.domain });
      if (profile) {
        findings = {
          ...profile.findings,
          logo: profile.findings.logo ? { ...profile.findings.logo, preview: `/v1/onboarding/lookups/${lookup.id}/logo` } : null,
        };
      }
    }
    return {
      id: lookup.id,
      status: lookup.status,
      domain: lookup.domain,
      website: lookup.website,
      personal: lookup.personal,
      cached: lookup.cached,
      pagesRead: lookup.pagesRead,
      checks: CHECK_IDS.map((id) => ({ id, status: lookup.checks?.[id] ?? 'pending' })),
      held,
      findings,
      error: lookup.error,
      createdAt: lookup.createdAt,
      finishedAt: lookup.finishedAt,
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([...this.running]);
  }
}
