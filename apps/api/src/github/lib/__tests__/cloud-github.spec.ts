import { describe, expect, it } from 'vitest';
import { CloudError } from '../../../cloud/lib/cloud-wire.js';
import { cloudProviderError } from '../cloud-github.js';
import { ProviderError } from '../github-provider.js';

describe("Otterflo Cloud's GitHub refusals as the provider's errors", () => {
  it("keep the cloud's code, reason and request id for error reports, with its words as the message", () => {
    const refusal = cloudProviderError(
      new CloudError(503, 'unavailable', 'GitHub refused Otterflo’s App here (suspended, or a permission not approved).', { reason: 'installation_forbidden' }, null, 'req_0001'),
    );
    expect(refusal.status).toBe(503);
    expect(refusal.problem?.code).toBe('unavailable');
    expect(refusal.message).toBe('GitHub refused Otterflo’s App here (suspended, or a permission not approved).');
    expect(refusal.reportFacts()).toEqual({ githubStatus: 503, problemCode: 'unavailable', cloudCode: 'unavailable', cloudReason: 'installation_forbidden', cloudRequestId: 'req_0001' });
    expect(refusal.detail).toMatchObject({ code: 'unavailable', reason: 'installation_forbidden', requestId: 'req_0001' });
  });

  it('pass a provider error through as it is', () => {
    const error = new ProviderError(404, 'GitHub answered 404: Not Found');
    expect(cloudProviderError(error)).toBe(error);
    expect(error.reportFacts()).toEqual({ githubStatus: 404, problemCode: null });
  });
});
