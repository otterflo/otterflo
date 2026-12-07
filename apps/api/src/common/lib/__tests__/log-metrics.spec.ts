import { describe, expect, it } from 'vitest';
import { LOG_METRICS, metricLine } from '../log-metrics.js';

describe('the tokens operators count in the log', () => {
  // The same strings as otterflo-cloud's deploy/infra/lib/monitoring.ts (LOG_SIGNALS), whose test pins them too.
  it('stay exactly what the alarms match', () => {
    expect(LOG_METRICS).toEqual({
      emailSent: 'metric=email_sent',
      signup: 'metric=signup',
      apiError: 'metric=api_error',
      runFailed: 'metric=run_failed',
    });
  });

  it('are followed by one JSON object on the same line', () => {
    const line = metricLine(LOG_METRICS.runFailed, {
      event: 'run.failed',
      reason: 'sandbox',
      runId: '7d3c9a2e-0000-4000-8000-000000000001',
      workspaceId: '0b9c6c1e-0000-4000-8000-000000000002',
      kind: 'task',
      agent: 'opencode',
    });
    expect(line).toBe(
      'metric=run_failed {"event":"run.failed","reason":"sandbox","runId":"7d3c9a2e-0000-4000-8000-000000000001","workspaceId":"0b9c6c1e-0000-4000-8000-000000000002","kind":"task","agent":"opencode"}',
    );
    expect(JSON.parse(line.slice(line.indexOf(' ') + 1))).toMatchObject({ reason: 'sandbox' });
    expect(line).not.toContain('\n');
  });
});
