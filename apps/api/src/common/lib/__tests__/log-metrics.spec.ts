import { describe, expect, it } from 'vitest';
import { LOG_METRICS } from '../log-metrics.js';

describe('the tokens operators count in the log', () => {
  // The same strings as otterflo-cloud's deploy/infra/lib/monitoring.ts (LOG_SIGNALS), whose test pins them too.
  it('stay exactly what the alarms match', () => {
    expect(LOG_METRICS).toEqual({ emailSent: 'metric=email_sent', signup: 'metric=signup' });
  });
});
