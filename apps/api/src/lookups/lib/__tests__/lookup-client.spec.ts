import { describe, expect, it } from 'vitest';
import { CloudClient } from '../../../cloud/lib/cloud-client.js';
import type { CloudTransport, TransportRequest } from '../../../cloud/lib/cloud-transport.js';
import { FakeCloud } from '../../../cloud/lib/fake-cloud.js';
import { FAKE_AVAILABLE, FakeCloudLookups, type FakeCloudLookupsSeed } from '../fake-cloud-lookups.js';
import { cloudLookupBackend, ownLookupBackend } from '../lookup-client.js';
import { readAvailability, readLookupAnswer } from '../lookup-wire.js';
import { lookupById } from '@otterflo/lookups';

const SERVER = '0b9c2f3e-1d4a-4c5b-9e8f-7a6b5c4d3e2f';
const WORKSPACE = '5d1c7b8a-2e3f-4a5b-8c9d-0e1f2a3b4c5d';
const TOKEN = 'own-lookup-service-token-0123456789';

describe("a server's own lookup service", () => {
  it('reads <url>/lookups/availability and posts to <url>/lookups/:lookup with its token', async () => {
    const seen: TransportRequest[] = [];
    const transport: CloudTransport = async (request) => {
      seen.push(request);
      return { status: 200, headers: {}, text: JSON.stringify(request.method === 'GET' ? { version: 1, lookups: [] } : { answer: { found: false, nextCursor: null }, costMicros: 0 }) };
    };
    const service = ownLookupBackend({ baseUrl: 'https://web.acme.example/v1/', token: TOKEN, transport });
    expect(service.kind).toBe('own');
    await service.availability({ workspaceId: null });
    await service.call('company_lookup', { input: { company: 'acme.example' }, maxCostMicros: 20_000 }, { workspaceId: WORKSPACE }, 30_000);
    expect(seen.map((request) => [request.method, request.url])).toEqual([
      ['GET', 'https://web.acme.example/v1/lookups/availability'],
      ['POST', 'https://web.acme.example/v1/lookups/company_lookup'],
    ]);
    // Availability without a workspace sends none, and no body.
    expect(seen[0]!.headers).not.toHaveProperty('otterflo-workspace');
    expect(seen[0]!.body).toBeUndefined();
    expect(seen[1]!.headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, 'otterflo-workspace': WORKSPACE });
  });

  it('answers 404 for a service that has no lookups', async () => {
    const service = ownLookupBackend({ baseUrl: 'https://web.acme.example', token: TOKEN, transport: async () => ({ status: 404, headers: {}, text: 'Not Found' }) });
    await expect(service.availability({ workspaceId: null })).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });
});

describe("Otterflo Cloud's lookup service, on the fake cloud", () => {
  function linked(options: { services?: Array<'plugins' | 'models' | 'github' | 'storage'>; seed?: FakeCloudLookupsSeed } = {}) {
    const fake = new FakeCloud();
    const lookups = new FakeCloudLookups(fake, options.seed);
    lookups.attach();
    const { key, instance } = fake.issueKey(options.services ? { services: options.services } : {});
    const client: CloudClient = new CloudClient({
      baseUrl: 'https://cloud.otterflo.example',
      transport: fake.transport,
      version: '2026.12.0',
      credentials: async () => ({ authorization: `Bearer ${key}`, serverId: SERVER }),
      ensureWorkspace: async (workspaceId) => {
        await client.request({ method: 'PUT', path: `/v1/instance/workspaces/${workspaceId}`, body: { name: 'Acme Studio', slug: 'acme-studio' } });
      },
    });
    return { fake, lookups, instance, backend: cloudLookupBackend(client) };
  }

  it('says every lookup with a catalog price is available at it, the rest not offered', async () => {
    const { backend } = linked();
    const read = readAvailability(await backend.availability({ workspaceId: null }));
    expect([...read.lookups.values()].filter((state) => state.available)).toHaveLength(FAKE_AVAILABLE.length + 2);
    expect(read.lookups.get('company_lookup')).toEqual({ available: true, reason: null, price: lookupById('company_lookup')!.price });
    expect(read.lookups.get('flight_search')).toEqual({ available: true, reason: null, price: lookupById('flight_search')!.price });
    expect(read.lookups.get('laws_and_regulations')).toEqual({ available: false, reason: 'not_offered', price: null });
    expect(FAKE_AVAILABLE).toHaveLength(60);
    expect(FAKE_AVAILABLE).not.toContain('laws_and_regulations');
    expect(FAKE_AVAILABLE).not.toContain('clinical_trials');
  });

  it("takes the seed's available, paused lookups and answers", async () => {
    const { backend } = linked({ seed: { available: ['laws_and_regulations'], off: ['news_search'], answers: { flight_search: { flights: [{ price: 210, airlines: ['Acme Air'] }] } } } });
    const read = readAvailability(await backend.availability({ workspaceId: WORKSPACE }));
    expect(read.lookups.get('laws_and_regulations')?.available).toBe(true);
    expect(read.lookups.get('flight_search')?.available).toBe(true);
    expect(read.lookups.get('news_search')).toMatchObject({ available: false, reason: 'paused' });
    const answer = await backend.call('flight_search', { input: { from: 'AUS', to: 'SFO', departDate: '2027-01-10' }, maxCostMicros: 25_000 }, { workspaceId: WORKSPACE }, 30_000);
    expect(answer).toMatchObject({ answer: { found: true, flights: [{ price: 210 }] } });
    await expect(backend.call('news_search', { input: { query: 'acme' }, maxCostMicros: 2000 }, { workspaceId: WORKSPACE }, 30_000)).rejects.toMatchObject({ status: 503, details: { reason: 'paused' } });
  });

  it('answers fixtures on acme.example, a cursor chain, and the failures by their inputs', async () => {
    const { backend, lookups } = linked();
    const call = (lookup: string, input: Record<string, unknown>, maxCostMicros = 200_000) => backend.call(lookup, { input, maxCostMicros }, { workspaceId: WORKSPACE }, 30_000);
    const company = readLookupAnswer(lookupById('company_lookup')!, {}, await call('company_lookup', { company: 'acme.example' }));
    expect(company).toMatchObject({ answer: { company: { name: 'Acme', domain: 'acme.example' }, found: true }, costMicros: 20_000 });
    const first = readLookupAnswer(lookupById('news_search')!, {}, await call('news_search', { query: 'acme launch' }));
    expect(first.answer.nextCursor).toBe('lc_fake_page_2');
    const second = readLookupAnswer(lookupById('news_search')!, {}, await call('news_search', { query: 'acme launch', cursor: first.answer.nextCursor }));
    expect(second.answer.nextCursor).toBeNull();
    expect(await call('company_lookup', { company: 'nothing' })).toMatchObject({ answer: { found: false }, costMicros: 0 });
    await expect(call('company_lookup', { company: 'unavailable' })).rejects.toMatchObject({ status: 503, details: { reason: 'supplier_down' } });
    await expect(call('company_lookup', { company: 'pricey' })).rejects.toMatchObject({ status: 409, code: 'price_changed' });
    // A hold under the service's worst case is a price change too.
    await expect(call('company_lookup', { company: 'acme.example' }, 1)).rejects.toMatchObject({ status: 409, code: 'price_changed' });
    await expect(call('company_lookup', { company: 'acme.example', extra: true })).rejects.toMatchObject({ status: 400, code: 'invalid' });
    await expect(call('laws_and_regulations', { query: 'data retention' })).rejects.toMatchObject({ status: 503, details: { reason: 'not_offered' } });
    await expect(call('web_search', { query: 'x' })).rejects.toMatchObject({ status: 404, details: { reason: 'no_such_lookup' } });
    expect(lookups.calls.map((one) => [one.lookup, one.status])).toContainEqual(['company_lookup', 409]);
  });

  it('refuses a key without `models`, a used-up allowance, and a person on a self-hosted server', async () => {
    const off = linked({ services: ['plugins', 'storage'] });
    await expect(off.backend.availability({ workspaceId: null })).rejects.toMatchObject({ status: 403, code: 'service_off' });
    const spent = linked();
    spent.instance.services.models.state = 'plan_limit';
    await expect(spent.backend.call('company_lookup', { input: { company: 'acme.example' }, maxCostMicros: 20_000 }, { workspaceId: WORKSPACE }, 30_000)).rejects.toMatchObject({ status: 403, code: 'plan_limit' });
    const linkedOne = linked();
    await expect(linkedOne.backend.call('company_lookup', { input: { company: 'acme.example' }, maxCostMicros: 20_000, userId: 'u' }, { workspaceId: WORKSPACE }, 30_000)).rejects.toMatchObject({ status: 400 });
  });
});
