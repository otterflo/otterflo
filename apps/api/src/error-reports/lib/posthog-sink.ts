// Where error reports go when error tracking is on: PostHog, through posthog-node (contracts/
// product-api.md, "Error tracking"). The only file that loads PostHog's libraries, and only when a
// project token is set: a server without one never imports them. Framework-free.
import { scrubText, STACK_MAX_CHARS } from './scrub.js';

/** What every report adds: scalars only, already scrubbed. */
export type ReportProperties = Record<string, string | number | boolean | null>;

export interface SinkEvent {
  /** The person's id; null for a report about no one (a personless event). */
  distinctId: string | null;
  properties: ReportProperties;
}

/** Where reports go. ErrorReportsService's only way out; a fake in the tests. */
export interface ErrorSink {
  /** An error of this server: its stack read as Node's. */
  server(error: Error, event: SinkEvent): void;
  /** An error of the web app, relayed: its stack read as a browser's. */
  browser(error: Error, event: SinkEvent & { handled: boolean; mechanism: string }): void;
  /** Sends what is queued, within `timeoutMs`; nothing is sent after. */
  shutdown(timeoutMs: number): Promise<void>;
}

/** The parts of posthog-node and @posthog/core used here, so the tests can stand in for them. */
export interface PosthogModules {
  PostHog: new (token: string, options: Record<string, unknown>) => {
    captureException(error: unknown, options?: { distinctId?: string; properties?: Record<string, unknown> }): void;
    capture(message: { event: string; distinctId?: string; properties?: Record<string, unknown>; _originatedFromCaptureException?: boolean }): void;
    shutdown(timeoutMs?: number): Promise<void>;
  };
  /** A builder of `$exception_list` for a browser's stack (posthog-js's own parsers). */
  browserExceptionList(error: Error, mechanism: { handled: boolean; type: string }): Record<string, unknown>;
}

/** posthog-node, and @posthog/core's browser stack parsers, loaded on demand. */
export async function loadPosthog(): Promise<PosthogModules> {
  const [{ PostHog }, tracking] = await Promise.all([import('posthog-node'), import('@posthog/core/error-tracking')]);
  const builder = new tracking.ErrorPropertiesBuilder(
    [new tracking.ErrorCoercer()],
    tracking.createStackParser('web:javascript', tracking.chromeStackLineParser, tracking.geckoStackLineParser),
  );
  return {
    PostHog: PostHog as unknown as PosthogModules['PostHog'],
    browserExceptionList: (error, mechanism) => ({ ...builder.buildFromUnknown(error, { mechanism }) }),
  };
}

/** Strings anywhere in an event, scrubbed once more: what PostHog's library adds (source lines around a frame) included. */
export function scrubDeep(value: unknown, secrets: readonly string[], depth = 0): unknown {
  if (typeof value === 'string') return scrubText(value, secrets, STACK_MAX_CHARS);
  if (value === null || typeof value !== 'object' || depth > 10) return value;
  if (Array.isArray(value)) return value.map((item) => scrubDeep(item, secrets, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = scrubDeep(item, secrets, depth + 1);
  return out;
}

/**
 * PostHog, as reports reach it: no GeoIP, no person profiles, nothing captured on its own (no
 * process handlers: the API's exception filter decides), memory only, and every event's strings
 * scrubbed again just before it leaves (`beforeSend`).
 */
export async function createPosthogSink(
  input: { token: string; host: string; secrets: readonly string[] },
  load: () => Promise<PosthogModules> = loadPosthog,
): Promise<ErrorSink> {
  const modules = await load();
  const client = new modules.PostHog(input.token, {
    host: input.host,
    disableGeoip: true,
    enableExceptionAutocapture: false,
    persistence: 'memory',
    flushAt: 20,
    flushInterval: 10_000,
    beforeSend: (event: { properties?: Record<string, unknown> } | null) =>
      event ? { ...event, properties: scrubDeep(event.properties ?? {}, input.secrets) as Record<string, unknown> } : event,
  });
  const base = (event: SinkEvent) => ({
    ...(event.distinctId ? { distinctId: event.distinctId } : {}),
    properties: { ...event.properties, $process_person_profile: false },
  });
  return {
    server(error, event) {
      client.captureException(error, base(event));
    },
    browser(error, event) {
      const { distinctId, properties } = base(event);
      client.capture({
        event: '$exception',
        ...(distinctId ? { distinctId } : {}),
        properties: { ...properties, ...modules.browserExceptionList(error, { handled: event.handled, type: event.mechanism }) },
        // Built as captureException builds it, with the browser's parsers.
        _originatedFromCaptureException: true,
      });
    },
    shutdown: (timeoutMs) => client.shutdown(timeoutMs),
  };
}
