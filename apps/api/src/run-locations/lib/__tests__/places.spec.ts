import { describe, expect, it } from 'vitest';
import { billingOf, checkOrderShape, defaultRunOrder, kindOffMessage, parseWhere, placementCost, settingsOf, withPlaceAdded } from '../places.js';

const MAC = 'mac:3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11';
const SERVER = 'server:4a1d9b63-7e2f-4b9f-8b4d-3b0f8a2c1d22';
const RUNNER = 'runner:5b2e0c74-8f3a-4c0a-9c5e-4c1a9b3d2e33';

describe('places', () => {
  it('reads every kind of where, and nothing else', () => {
    expect(parseWhere('cloud')).toEqual({ kind: 'cloud', id: null });
    expect(parseWhere(MAC.toUpperCase().replace('MAC', 'mac'))).toEqual({ kind: 'mac', id: MAC.slice(4) });
    expect(parseWhere(SERVER)?.kind).toBe('server');
    expect(parseWhere(RUNNER)?.kind).toBe('runner');
    for (const junk of ['auto', 'docker', 'mac:nope', 'server:', 42, null]) expect(parseWhere(junk)).toBeNull();
  });

  it('says who pays at each place', () => {
    expect(billingOf('mac')).toEqual({ model: 'plan', compute: 'own' });
    expect(billingOf('server')).toEqual({ model: 'plan', compute: 'own' });
    expect(billingOf('runner')).toEqual({ model: 'keys', compute: 'own' });
    expect(billingOf('cloud', { sandboxTime: false })).toEqual({ model: 'keys', compute: 'own' });
    expect(billingOf('cloud', { sandboxTime: true })).toEqual({ model: 'keys', compute: 'otterflo' });
  });

  it("costs only onto keys from a plan, or onto Otterflo's time past the included time", () => {
    const plan = billingOf('mac');
    expect(placementCost(plan, billingOf('server'), false)).toEqual({ costs: false, ontoKeys: false, billingChanged: false });
    expect(placementCost(plan, billingOf('cloud'), false)).toMatchObject({ costs: true, ontoKeys: true, billingChanged: true });
    const keys = billingOf('runner');
    expect(placementCost(keys, billingOf('cloud', { sandboxTime: true }), false)).toEqual({ costs: false, ontoKeys: false, billingChanged: true });
    expect(placementCost(keys, billingOf('cloud', { sandboxTime: true }), true).costs).toBe(true);
  });

  it('checks an order: 1 to 5 places, no repeats', () => {
    expect(checkOrderShape([])).toEqual({ problem: 'A run order needs at least one place.' });
    expect(checkOrderShape([{ where: 'cloud' }, { where: 'CLOUD' }])).toEqual({ problem: 'cloud is in the order twice.' });
    expect('problem' in checkOrderShape(Array.from({ length: 6 }, () => ({ where: 'cloud' })))).toBe(true);
    expect(checkOrderShape([{ where: 'auto' }])).toMatchObject({ problem: expect.stringContaining("isn't a place") });
    expect(checkOrderShape([{ where: MAC }, { where: 'cloud' }])).toEqual({ places: [parseWhere(MAC), parseWhere('cloud')] });
  });

  it("adds a new place before Otterflo cloud and team servers, never after cloud", () => {
    expect(withPlaceAdded([{ where: 'cloud' }], MAC)).toEqual([{ where: MAC }, { where: 'cloud' }]);
    expect(withPlaceAdded([{ where: MAC }, { where: 'cloud' }], SERVER)).toEqual([{ where: MAC }, { where: SERVER }, { where: 'cloud' }]);
    expect(withPlaceAdded([{ where: SERVER }, { where: RUNNER }, { where: 'cloud' }], MAC)).toEqual([{ where: MAC }, { where: SERVER }, { where: RUNNER }, { where: 'cloud' }]);
    expect(withPlaceAdded([{ where: MAC }], MAC)).toEqual([{ where: MAC }]);
  });

  it('fills the defaults in, and keeps what was set', () => {
    // Agents a run starts use the workspace's keys until the person lends them their plan.
    expect(defaultRunOrder()).toEqual({ order: [{ where: 'cloud' }], whenItCosts: 'wait', whenAway: 'move', moveAfterSeconds: 120, helpersOnMyPlan: false });
    expect(settingsOf(null)).toEqual({ allow: { mac: true, server: true, machine: true }, keysFallback: 'within_budget', otterfloStarts: { where: 'cloud', then: null }, defaultOrder: [{ where: 'cloud' }] });
    const set = settingsOf({ allow: { server: false }, keysFallback: 'never', otterfloStarts: { where: RUNNER, then: 'cloud' }, defaultOrder: null });
    expect(set).toMatchObject({ allow: { mac: true, server: false, machine: true }, keysFallback: 'never', otterfloStarts: { where: RUNNER, then: 'cloud' } });
    expect(settingsOf({ otterfloStarts: { where: 'cloud', then: 'cloud' } }).otterfloStarts).toEqual({ where: 'cloud', then: null });
    expect(kindOffMessage('Acme', 'server')).toBe("Acme doesn't allow runs on personal servers.");
  });
});
