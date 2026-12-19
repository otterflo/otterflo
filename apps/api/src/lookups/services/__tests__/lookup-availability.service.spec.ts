import { describe, expect, it } from 'vitest';
import { WebServiceError } from '../../../web-tools/lib/web-wire.js';
import type { LookupBackend } from '../../lib/lookup-client.js';
import { AVAILABILITY_RETRY_MS, AVAILABILITY_TTL_MS, LookupAvailabilityService } from '../lookup-availability.service.js';

const AVAILABLE = { version: 1, lookups: [{ id: 'company_lookup', available: true, reason: null, price: { unit: 'call', micros: 20000, fromMicros: 20000, missesCharged: false } }] };

function service(kind: 'cloud' | 'own', answers: Array<() => unknown>) {
  let asked = 0;
  const backend: LookupBackend = {
    kind,
    availability: async () => {
      const answer = answers[Math.min(asked, answers.length - 1)]!;
      asked += 1;
      return answer();
    },
    call: async () => null,
  };
  return { backend, asked: () => asked };
}

describe('the lookup service\'s availability, kept (contracts/lookups.md, "Availability")', () => {
  it('keeps an answer 10 minutes, and asks again after an invalidation', async () => {
    let now = 0;
    const availability = new LookupAvailabilityService();
    availability.now = () => now;
    const { backend, asked } = service('cloud', [() => AVAILABLE]);
    expect((await availability.of(backend, null)).lookups.get('company_lookup')?.available).toBe(true);
    now = AVAILABILITY_TTL_MS - 1;
    await availability.of(backend, null);
    expect(asked()).toBe(1);
    now = AVAILABILITY_TTL_MS;
    await availability.of(backend, null);
    expect(asked()).toBe(2);
    availability.invalidate();
    await availability.of(backend, null);
    expect(asked()).toBe(3);
  });

  it('keeps what it last knew after a failure, for a minute', async () => {
    let now = 0;
    const availability = new LookupAvailabilityService();
    availability.now = () => now;
    const { backend, asked } = service('cloud', [
      () => AVAILABLE,
      () => {
        throw new WebServiceError(0, 'unreachable', 'down');
      },
    ]);
    await availability.of(backend, null);
    now = AVAILABILITY_TTL_MS;
    expect((await availability.of(backend, null)).lookups.get('company_lookup')?.available).toBe(true);
    now += AVAILABILITY_RETRY_MS - 1;
    await availability.of(backend, null);
    expect(asked()).toBe(2);
    now += 1;
    await availability.of(backend, null);
    expect(asked()).toBe(3);
  });

  it("knows a server's own service that answers 404 has no lookups", async () => {
    const availability = new LookupAvailabilityService();
    const { backend } = service('own', [
      () => {
        throw new WebServiceError(404, 'not_found', 'Not Found');
      },
    ]);
    expect((await availability.of(backend, null)).lookups.size).toBe(0);
  });

  it('asks once for callers that come together', async () => {
    const availability = new LookupAvailabilityService();
    const { backend, asked } = service('cloud', [() => AVAILABLE]);
    await Promise.all([availability.of(backend, null), availability.of(backend, null), availability.of(backend, null)]);
    expect(asked()).toBe(1);
  });
});
