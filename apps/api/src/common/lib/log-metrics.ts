// Fixed tokens in log lines that operators count (hosted Otterflo's CloudWatch alarms count them with metric filters:
// otterflo-cloud deploy/infra/lib/monitoring.ts, LOG_SIGNALS). Reword a line freely, but keep its token: the filter
// matches the token exactly, and both repositories' tests pin the same strings. No address or name goes with them
// (contracts/product-api.md, "Log lines for alarms").
export const LOG_METRICS = {
  /** One per email handed to the mail transport. */
  emailSent: 'metric=email_sent',
  /** One per person who signs up, whichever way. */
  signup: 'metric=signup',
  /** One per unhandled error the API answered with a 5xx: `metricLine` with ApiErrorFields. */
  apiError: 'metric=api_error',
  /** One per run that ends `failed`: `metricLine` with RunFailedFields. */
  runFailed: 'metric=run_failed',
} as const;

/** After `metric=api_error`: the route's pattern and the error's class, never the path, the query or the message. */
export interface ApiErrorFields {
  event: 'api.error';
  method: string;
  route: string;
  status: number;
  error: string;
}

/** After `metric=run_failed`: ids, the run's kind and agent, and the reason (runs/lib/failure-reasons.ts). */
export interface RunFailedFields {
  event: 'run.failed';
  reason: string;
  runId: string;
  workspaceId: string;
  kind: string;
  agent: string | null;
}

/** The token, a space and one JSON object, on one line. */
export function metricLine(token: (typeof LOG_METRICS)['apiError'], fields: ApiErrorFields): string;
export function metricLine(token: (typeof LOG_METRICS)['runFailed'], fields: RunFailedFields): string;
export function metricLine(token: string, fields: ApiErrorFields | RunFailedFields): string {
  return `${token} ${JSON.stringify(fields)}`;
}
