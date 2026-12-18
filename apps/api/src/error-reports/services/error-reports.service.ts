import { Inject, Injectable, Logger, type OnApplicationShutdown, Optional } from '@nestjs/common';
import type { Request } from 'express';
import { OTTERFLO_RELEASE } from '../../cloud/lib/cloud-wire.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { ERROR_SECRETS, ERROR_SINK } from '../lib/error-sink.js';
import type { ErrorSink, ReportProperties } from '../lib/posthog-sink.js';
import { currentRequestFacts, type RequestFacts, requestFacts } from '../lib/request-facts.js';
import { asError, environmentSecrets, scrubError, scrubFacts, scrubText } from '../lib/scrub.js';

/** Ids as Otterflo makes them. */
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** How long shutdown waits for queued reports to go. */
const SHUTDOWN_MS = 5_000;

/** Facts an error knows about itself beside its message (ProviderError: GitHub's status, the operation). */
export interface ReportsOwnFacts {
  reportFacts(): Record<string, unknown>;
}

const ownFacts = (error: unknown): Record<string, unknown> =>
  error && typeof (error as Partial<ReportsOwnFacts>).reportFacts === 'function' ? ((error as ReportsOwnFacts).reportFacts() ?? {}) : {};

export interface ReportContext {
  /** The person the failure happened to. Unset: the current request's. */
  userId?: string | null;
  /** The workspace it happened in. Unset: the current request's. */
  workspaceId?: string | null;
  /** Facts that say what failed: the repo, an operation's name. Scalars only; scrubbed. */
  details?: Record<string, unknown>;
}

/** A web app's error, as `POST /v1/error-reports` takes it. */
export interface BrowserErrorReport {
  /** `error`: uncaught; `rejection`: a promise nobody caught; `boundary`: a screen's error boundary caught it. */
  source: 'error' | 'rejection' | 'boundary';
  name: string;
  message: string;
  stack: string | null;
  /** The app's route pattern: `/w/$workspace/files/$`. */
  route: string | null;
}

const MECHANISMS: Record<BrowserErrorReport['source'], string> = { error: 'onerror', rejection: 'onunhandledrejection', boundary: 'react' };

/**
 * Error tracking (contracts/product-api.md, "Error tracking"): off unless POSTHOG_PROJECT_TOKEN is
 * set, and then every unhandled 5xx (the exception filter), every handled failure that hides its
 * cause (`report`, GitHub's refusals first) and the web app's errors (`browser`) go to PostHog, with
 * the person's and the workspace's ids, the route's pattern, the environment and the version, and
 * nothing else of the request. Messages, stacks and facts are scrubbed of anything token-shaped and
 * of the server's own secrets. Off, every method returns at once and nothing is sent.
 */
@Injectable()
export class ErrorReportsService implements OnApplicationShutdown {
  private readonly logger = new Logger('ErrorReports');
  private readonly secrets: string[];
  private readonly common: ReportProperties;
  private failed = false;

  constructor(
    @InjectEnv() env: Env,
    @Inject(ERROR_SINK) private readonly sink: ErrorSink | null,
    @Optional() @Inject(ERROR_SECRETS) secrets?: readonly string[],
  ) {
    this.secrets = [...(secrets ?? environmentSecrets(process.env))];
    this.common = {
      service: 'api',
      environment: env.OTTERFLO_CLOUD_SERVICE_TOKEN ? 'hosted' : 'self-hosted',
      version: env.OTTERFLO_VERSION ?? OTTERFLO_RELEASE,
    };
    if (sink) this.logger.log(`Error tracking is on: reports go to ${new URL(env.POSTHOG_HOST).host}.`);
  }

  get enabled(): boolean {
    return this.sink !== null;
  }

  /**
   * A handled failure that hides its cause behind Otterflo's own words: a provider's refusal
   * answered as "GitHub couldn't list the pull requests". `kind` names the place
   * (`github.pull_list`); the error's own facts (`reportFacts`) and `details` go with it.
   */
  report(kind: string, error: unknown, context: ReportContext = {}): void {
    if (!this.sink) return;
    const request = currentRequestFacts();
    this.send(kind, error, true, request, { ...ownFacts(error), ...(context.details ?? {}) }, {
      userId: context.userId !== undefined ? context.userId : (request?.userId ?? null),
      workspaceId: context.workspaceId !== undefined ? context.workspaceId : (request?.workspaceId ?? null),
    });
  }

  /** An error nobody handled, which the API answered with `status` (the exception filter). */
  unhandled(error: unknown, req: Request, status: number): void {
    if (!this.sink) return;
    const request = requestFacts(req);
    this.send('unhandled', error, false, request, { ...ownFacts(error), status }, request);
  }

  /** The web app's error, relayed by `POST /v1/error-reports`, for the person signed in, if any. */
  browser(report: BrowserErrorReport, who: { userId: string | null; workspaceId: string | null }): void {
    if (!this.sink) return;
    try {
      const scrubbed = scrubError(Object.assign(new Error(report.message), { name: report.name, stack: report.stack ?? undefined }), this.secrets);
      const properties = this.properties('web.error', report.source === 'boundary', null, {}, who);
      properties.service = 'web';
      properties.route = report.route ? scrubText(report.route, this.secrets, 300) : '(unknown)';
      this.sink.browser(asError(scrubbed), {
        distinctId: idOrNull(who.userId),
        properties,
        handled: report.source === 'boundary',
        mechanism: MECHANISMS[report.source],
      });
    } catch (failure) {
      this.failedOnce(failure);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (!this.sink) return;
    // Whatever is still queued goes before the process ends.
    await this.sink.shutdown(SHUTDOWN_MS).catch((failure: unknown) => this.logger.warn(`Error reports not sent at shutdown: ${String(failure)}`));
  }

  private send(
    kind: string,
    error: unknown,
    handled: boolean,
    request: Pick<RequestFacts, 'method' | 'route'> | null,
    facts: Record<string, unknown>,
    who: { userId: string | null; workspaceId: string | null },
  ): void {
    try {
      const properties = this.properties(kind, handled, request, facts, who);
      this.sink!.server(asError(scrubError(error, this.secrets)), { distinctId: idOrNull(who.userId), properties });
    } catch (failure) {
      this.failedOnce(failure);
    }
  }

  private properties(
    kind: string,
    handled: boolean,
    request: Pick<RequestFacts, 'method' | 'route'> | null,
    facts: Record<string, unknown>,
    who: { userId: string | null; workspaceId: string | null },
  ): ReportProperties {
    return {
      ...scrubFacts(facts, this.secrets),
      ...this.common,
      kind,
      handled,
      route: request?.route ?? '(none)',
      ...(request ? { method: request.method } : {}),
      userId: idOrNull(who.userId),
      workspaceId: idOrNull(who.workspaceId),
    };
  }

  /** A report that couldn't be made never fails what made it; the log says so once. */
  private failedOnce(failure: unknown): void {
    if (this.failed) return;
    this.failed = true;
    this.logger.warn(`An error report couldn't be made: ${failure instanceof Error ? failure.name : typeof failure}`);
  }
}

function idOrNull(id: string | null | undefined): string | null {
  return id && ID.test(id) ? id : null;
}
