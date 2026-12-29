import { describe, expect, it } from 'vitest';
import { allowedIn, applyPolicy, isPolicyKey, keysToSeed, mergeTools, permits, PolicyInputError, policyOf, PolicySnapshot, type PolicyTools, readTools, sharedPolicy, toolCounts } from '../policy.js';

describe('which apps teams can use', () => {
  it('allows every app in any mode unless a row says no', () => {
    expect(allowedIn('any', null)).toBe(true);
    expect(allowedIn('any', { allowed: true })).toBe(true);
    expect(allowedIn('any', { allowed: false })).toBe(false);
  });

  it('allows only approved apps in approved mode', () => {
    expect(allowedIn('approved', null)).toBe(false);
    expect(allowedIn('approved', { allowed: true })).toBe(true);
    expect(allowedIn('approved', { allowed: false })).toBe(false);
  });

  it('names a catalog provider or a custom server, nothing else', () => {
    expect(isPolicyKey('hubspot')).toBe(true);
    expect(isPolicyKey('google-ads')).toBe(true);
    expect(isPolicyKey('mcp:0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41')).toBe(true);
    expect(isPolicyKey('mcp:nope')).toBe(false);
    expect(isPolicyKey('HubSpot')).toBe(false);
    expect(isPolicyKey('../etc')).toBe(false);
  });
});

describe("a call's rule under the policy", () => {
  it('takes a lock’s rule, whatever the account says', () => {
    expect(applyPolicy('allowed', { kind: 'lock', rule: 'off' })).toBe('off');
    expect(applyPolicy('off', { kind: 'lock', rule: 'ask' })).toBe('ask');
  });

  it('takes the stricter of the account’s rule and a floor', () => {
    expect(applyPolicy('allowed', { kind: 'floor', rule: 'ask' })).toBe('ask');
    expect(applyPolicy('needs_approval', { kind: 'floor', rule: 'ask' })).toBe('ask');
    expect(applyPolicy('off', { kind: 'floor', rule: 'ask' })).toBe('off');
  });

  it('keeps the account’s rule with no policy', () => {
    expect(applyPolicy('needs_approval', null)).toBe('needs_approval');
  });

  it('lets no lock move money without a person, however it came to be there', () => {
    const tools: PolicyTools = { 'ads.budget.update': { kind: 'lock', rule: 'allowed' }, 'ads.bids.update': { kind: 'lock', rule: 'needs_approval' }, 'ads.campaigns.stop': { kind: 'lock', rule: 'off' } };
    const asks = { kind: 'lock', rule: 'ask' };
    expect(policyOf(tools, 'ads.budget.update', 'spend')).toEqual(asks);
    expect(policyOf(tools, 'ads.bids.update', 'spend')).toEqual(asks);
    expect(policyOf(tools, 'ads.campaigns.stop', 'spend')).toEqual({ kind: 'lock', rule: 'off' });
    // What isn't money goes by its lock.
    expect(policyOf(tools, 'ads.budget.update', 'change')).toEqual({ kind: 'lock', rule: 'allowed' });
    const snapshot = new PolicySnapshot('any', [{ key: 'google-ads', allowed: true, tools }]);
    expect(snapshot.apply('google-ads', 'ads.budget.update', 'ask', 'spend')).toEqual({ rule: 'ask', policy: asks });
    expect(snapshot.apply('google-ads', 'ads.budget.update', 'ask', 'change').rule).toBe('allowed');
  });

  it('never lets an account change a locked tool, nor loosen a floor', () => {
    expect(permits({ kind: 'lock', rule: 'off' }, 'off')).toBe(false);
    expect(permits({ kind: 'floor', rule: 'ask' }, 'allowed')).toBe(false);
    expect(permits({ kind: 'floor', rule: 'ask' }, 'needs_approval')).toBe(false);
    expect(permits({ kind: 'floor', rule: 'ask' }, 'ask')).toBe(true);
    expect(permits({ kind: 'floor', rule: 'ask' }, 'off')).toBe(true);
    expect(permits(null, 'allowed')).toBe(true);
  });
});

describe('tools in a PUT', () => {
  const known = [
    { api: 'hubspot.contacts.create', title: 'Create a contact', takes: ['allowed', 'needs_approval', 'ask', 'off'] as const },
    { api: 'hubspot.budget.update', title: 'Change a budget', takes: ['ask', 'off'] as const },
  ];

  it('sets, replaces and clears tools, keeping the others', () => {
    const current = { 'hubspot.contacts.create': { kind: 'floor' as const, rule: 'ask' as const } };
    expect(mergeTools(current, { 'hubspot.budget.update': { kind: 'lock', rule: 'off' } }, known)).toEqual({
      'hubspot.contacts.create': { kind: 'floor', rule: 'ask' },
      'hubspot.budget.update': { kind: 'lock', rule: 'off' },
    });
    expect(mergeTools(current, { 'hubspot.contacts.create': null }, known)).toEqual({});
  });

  it('drops a floor of Runs: it holds nothing back', () => {
    expect(mergeTools({}, { 'hubspot.contacts.create': { kind: 'floor', rule: 'allowed' } }, known)).toEqual({});
  });

  it('refuses an unknown tool, a bad shape, and a rule the tool’s ability doesn’t take', () => {
    expect(() => mergeTools({}, { 'hubspot.nope': { kind: 'lock', rule: 'off' } }, known)).toThrow(PolicyInputError);
    expect(() => mergeTools({}, { 'hubspot.contacts.create': { kind: 'pin', rule: 'off' } }, known)).toThrow(/kind/);
    expect(() => mergeTools({}, { 'hubspot.contacts.create': { kind: 'lock', rule: 'maybe' } }, known)).toThrow(/rule/);
    expect(() => mergeTools({}, { 'hubspot.budget.update': { kind: 'lock', rule: 'allowed' } }, known)).toThrow('Change a budget takes ask or off.');
    expect(() => mergeTools({}, [], known)).toThrow(PolicyInputError);
  });

  it('checks only shapes when the app’s tools can’t be listed', () => {
    expect(mergeTools({}, { 'anything.at.all': { kind: 'lock', rule: 'off' } }, null)).toEqual({ 'anything.at.all': { kind: 'lock', rule: 'off' } });
  });

  it('reads stored tools, dropping what isn’t a policy', () => {
    expect(readTools({ a: { kind: 'lock', rule: 'off' }, b: { kind: 'lock' }, c: 'off' })).toEqual({ a: { kind: 'lock', rule: 'off' } });
    expect(readTools(null)).toEqual({});
  });
});

describe('switching to approved', () => {
  it('seeds the keys in use that have no row yet, once each', () => {
    expect(keysToSeed(['notion', 'hubspot', 'notion', 'mcp:0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41'], [{ key: 'hubspot' }])).toEqual(['mcp:0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41', 'notion']);
  });
});

describe('summaries', () => {
  it('counts locks and floors', () => {
    expect(toolCounts({ a: { kind: 'lock', rule: 'off' }, b: { kind: 'floor', rule: 'ask' }, c: { kind: 'lock', rule: 'ask' } })).toEqual({ locked: 2, floors: 1 });
  });

  it('gives an ability a policy only when all its tools share it', () => {
    expect(sharedPolicy([{ kind: 'lock', rule: 'off' }, { kind: 'lock', rule: 'off' }])).toEqual({ kind: 'lock', rule: 'off' });
    expect(sharedPolicy([{ kind: 'lock', rule: 'off' }, null])).toBeNull();
    expect(sharedPolicy([{ kind: 'lock', rule: 'off' }, { kind: 'floor', rule: 'off' }])).toBeNull();
    expect(sharedPolicy([])).toBeNull();
  });
});

describe('a snapshot', () => {
  const snapshot = new PolicySnapshot('approved', [
    { key: 'hubspot', allowed: true, tools: { 'hubspot.emails.send': { kind: 'lock', rule: 'off' }, 'hubspot.contacts.create': { kind: 'floor', rule: 'ask' } } },
    { key: 'notion', allowed: false, tools: {} },
  ]);

  it('answers allowed, tools and a call’s rule', () => {
    expect(snapshot.isAllowed('hubspot')).toBe(true);
    expect(snapshot.isAllowed('notion')).toBe(false);
    expect(snapshot.isAllowed('slack')).toBe(false);
    expect(snapshot.apply('hubspot', 'hubspot.emails.send', 'allowed')).toEqual({ rule: 'off', policy: { kind: 'lock', rule: 'off' } });
    expect(snapshot.apply('hubspot', 'hubspot.contacts.create', 'allowed').rule).toBe('ask');
    expect(snapshot.apply('hubspot', 'hubspot.deals.update', 'needs_approval')).toEqual({ rule: 'needs_approval', policy: null });
  });

  it('reads a tool’s name as a name: a custom plugin may call one "constructor"', () => {
    expect(snapshot.apply('hubspot', 'constructor', 'ask')).toEqual({ rule: 'ask', policy: null });
    expect(snapshot.apply('slack', 'toString', 'allowed')).toEqual({ rule: 'allowed', policy: null });
    expect(policyOf(undefined, 'constructor')).toBeNull();
    expect(policyOf({ constructor: { kind: 'lock', rule: 'off' } } as unknown as PolicyTools, 'constructor')).toEqual({ kind: 'lock', rule: 'off' });
  });
});
