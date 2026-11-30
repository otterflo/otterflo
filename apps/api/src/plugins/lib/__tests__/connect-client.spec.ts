import { describe, expect, it } from 'vitest';
import { requestedByOf } from '../connect-client.js';
import { fakeRequestedBy } from '../fake-connect-client.js';

describe('who asked, for the cloud’s confirmation page', () => {
  it('sends the person’s name and address, leaving out what the cloud would refuse', () => {
    expect(requestedByOf({ name: ' Alex Morgan ', email: 'alex@acme.example' } as { name: string })).toEqual({ name: 'Alex Morgan' });
    expect(requestedByOf({ name: '' })).toEqual({});
    expect(requestedByOf({ name: 'x'.repeat(201) })).toEqual({});
    expect(requestedByOf({ name: null })).toEqual({});
  });

  it('is checked by the fake as strictly as the cloud checks it', () => {
    expect(fakeRequestedBy(undefined)).toBeUndefined();
    expect(fakeRequestedBy({ name: 'Sam Taylor', email: 'sam@acme.example' })).toEqual({ name: 'Sam Taylor', email: 'sam@acme.example' });
    expect(fakeRequestedBy({})).toEqual({});
    for (const bad of [{ name: '' }, { email: 'nope' }, { name: 'Sam', role: 'admin' }, 'Sam', null, ['Sam']]) {
      expect(() => fakeRequestedBy(bad)).toThrow(/requestedBy/);
    }
  });
});
