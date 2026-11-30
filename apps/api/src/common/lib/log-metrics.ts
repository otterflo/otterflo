// Fixed tokens in log lines that operators count (hosted Otterflo's CloudWatch alarms count them with metric filters:
// otterflo-cloud deploy/infra/lib/monitoring.ts, LOG_SIGNALS). Reword a line freely, but keep its token: the filter
// matches the token exactly, and both repositories' tests pin the same strings. No address or name goes with them.
export const LOG_METRICS = {
  /** One per email handed to the mail transport. */
  emailSent: 'metric=email_sent',
  /** One per person who signs up, whichever way. */
  signup: 'metric=signup',
} as const;
