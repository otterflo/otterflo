// Whether error tracking is on, and its sink (contracts/product-api.md, "Error tracking"). Framework-free.
import { createPosthogSink, type ErrorSink } from './posthog-sink.js';

/** Nest's token for the sink: null while error tracking is off. */
export const ERROR_SINK = Symbol('ERROR_SINK');
/** Nest's token for the secrets reports are scrubbed of: the environment's unless a test gives its own. */
export const ERROR_SECRETS = Symbol('ERROR_SECRETS');

export interface ErrorSinkSettings {
  POSTHOG_PROJECT_TOKEN?: string | undefined;
  POSTHOG_HOST: string;
}

/**
 * The sink for these settings: none without a project token, and then PostHog's libraries are
 * never loaded and nothing is ever sent. `create` is PostHog's, or a test's.
 */
export async function errorSinkFor(
  settings: ErrorSinkSettings,
  secrets: readonly string[],
  create: typeof createPosthogSink = createPosthogSink,
): Promise<ErrorSink | null> {
  const token = settings.POSTHOG_PROJECT_TOKEN?.trim();
  if (!token) return null;
  return create({ token, host: settings.POSTHOG_HOST, secrets });
}
