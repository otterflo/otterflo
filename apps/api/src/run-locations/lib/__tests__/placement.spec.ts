import { describe, expect, it } from 'vitest';
import { billingOf, type Place, type PlaceKind, type PlaceState } from '../places.js';
import { askSentence, reroutedSentence, waitingSentence, walk, whenAwayAction } from '../placement.js';

const place = (kind: PlaceKind, name: string, state: PlaceState, agents = ['claude-code'], options: { sandboxTime?: boolean } = {}): Place => ({
  where: kind === 'cloud' ? 'cloud' : `${kind}:${name}`,
  kind,
  name,
  billing: billingOf(kind, { sandboxTime: options.sandboxTime ?? false }),
  state,
  agents,
  reason: state === 'ready' ? null : `${name} is ${state}.`,
});

const base = { harness: 'claude-code', whenItCosts: 'wait' as const, keysFallback: 'within_budget' as const, overage: false };
const mac = (state: PlaceState) => place('mac', "Alex's MacBook Pro", state);
const server = (state: PlaceState) => place('server', 'alex-server', state);
const cloud = (state: PlaceState = 'ready') => place('cloud', 'Otterflo cloud', state);

describe('walk', () => {
  it('takes the first place when it is ready, with no fallback', () => {
    expect(walk({ ...base, places: [mac('ready'), cloud()] })).toEqual({ action: 'place', place: mac('ready'), fallback: null, costs: false });
  });

  it('falls back to a place with the same billing without asking', () => {
    const decision = walk({ ...base, places: [mac('asleep'), server('ready'), cloud()] });
    expect(decision).toMatchObject({ action: 'place', place: { kind: 'server' }, fallback: { from: { name: "Alex's MacBook Pro" }, reason: 'asleep', billingChanged: false, allowedBy: null } });
  });

  it('waits by default instead of falling onto keys, offering the place that could run it', () => {
    const decision = walk({ ...base, places: [mac('asleep'), cloud()] });
    expect(decision).toMatchObject({ action: 'wait', place: { kind: 'mac' }, reason: 'asleep', ask: false, offers: [{ where: 'cloud', costs: true }] });
  });

  it('goes on past a place that costs to a free one later in the order', () => {
    expect(walk({ ...base, places: [mac('offline'), cloud(), server('ready')] })).toMatchObject({ action: 'place', place: { kind: 'server' } });
  });

  it('asks with a card when the person said ask', () => {
    expect(walk({ ...base, whenItCosts: 'ask', places: [mac('asleep'), cloud()] })).toMatchObject({ action: 'wait', ask: true });
  });

  it('falls onto keys when the person allowed it, unless an admin blocked it', () => {
    expect(walk({ ...base, whenItCosts: 'allow', places: [mac('asleep'), cloud()] })).toMatchObject({
      action: 'place',
      place: { kind: 'cloud' },
      costs: true,
      fallback: { allowedBy: 'setting', billingChanged: true },
    });
    const blocked = walk({ ...base, whenItCosts: 'allow', keysFallback: 'never', places: [mac('asleep'), cloud()] });
    expect(blocked).toMatchObject({ action: 'wait', offers: [] });
  });

  it("treats Otterflo's time past the included time as a cost", () => {
    const team = place('runner', 'Acme build box', 'offline');
    const paid = place('cloud', 'Otterflo cloud', 'ready', ['claude-code'], { sandboxTime: true });
    expect(walk({ ...base, places: [team, paid], overage: false })).toMatchObject({ action: 'place', place: { kind: 'cloud' }, costs: false });
    expect(walk({ ...base, places: [team, paid], overage: true })).toMatchObject({ action: 'wait' });
  });

  it('lets a busy place take the run: it waits there for a slot, no fallback', () => {
    expect(walk({ ...base, places: [mac('busy'), server('ready')] })).toMatchObject({ action: 'place', place: { kind: 'mac', state: 'busy' }, fallback: null });
  });

  it('skips places that are off or lack the agent, and says so when nothing is left', () => {
    const antigravityOnly = place('mac', "Alex's MacBook Pro", 'ready', ['antigravity']);
    expect(walk({ ...base, places: [antigravityOnly, cloud('unavailable')] })).toEqual({ action: 'none', reasons: ['Otterflo cloud is unavailable.'] });
    expect(walk({ ...base, places: [place('server', 'alex-server', 'off'), cloud()] })).toMatchObject({ action: 'place', place: { kind: 'cloud' }, fallback: null });
  });

  it('treats a signed-out server as away', () => {
    expect(walk({ ...base, places: [server('signed_out'), cloud()] })).toMatchObject({ action: 'wait', reason: 'signed_out' });
  });

  it('places again from the place a run is leaving', () => {
    const from = { place: mac('asleep'), reason: 'asleep' as const };
    expect(walk({ ...base, places: [mac('asleep'), server('ready'), cloud()], from })).toMatchObject({ action: 'place', place: { kind: 'server' }, fallback: { reason: 'asleep' } });
    expect(walk({ ...base, places: [mac('asleep'), cloud()], from })).toMatchObject({ action: 'wait', place: { kind: 'mac' }, offers: [{ where: 'cloud' }] });
  });
});

describe('when a working run is away', () => {
  it('moves, except a Mac run with repo changes, which asks', () => {
    expect(whenAwayAction('move', false)).toBe('move');
    expect(whenAwayAction('move', true)).toBe('ask');
    expect(whenAwayAction('wait', true)).toBe('wait');
    expect(whenAwayAction('ask', false)).toBe('ask');
  });
});

describe('what people see', () => {
  const macRef = { where: 'mac:x', name: "Alex's MacBook Pro" };
  it('words a reroute, a wait and an ask as the contract does', () => {
    expect(reroutedSentence(macRef, { name: 'alex-server', kind: 'server' }, 'asleep')).toBe("Alex's MacBook Pro is asleep, so this ran on alex-server.");
    expect(reroutedSentence(macRef, { name: 'Otterflo cloud', kind: 'cloud' }, 'asleep', { costsIn: "on Acme's keys, within your $5.00 run budget" })).toBe(
      "Alex's MacBook Pro is asleep, so this ran in Otterflo cloud, on Acme's keys, within your $5.00 run budget.",
    );
    expect(waitingSentence(macRef, 'asleep', { name: 'Otterflo cloud', words: "Acme's keys" })).toBe(
      "Waiting for Alex's MacBook Pro, which is asleep. Otterflo cloud could run it now on Acme's keys.",
    );
    expect(askSentence(macRef, 'asleep', { name: 'Otterflo cloud', kind: 'cloud', words: "Acme's keys" })).toBe("Alex's MacBook Pro is asleep. Run this in Otterflo cloud on Acme's keys?");
    expect(askSentence(macRef, 'asleep', { name: 'Acme build box', kind: 'runner', words: "Acme's keys" })).toBe("Alex's MacBook Pro is asleep. Run this on Acme build box, on Acme's keys?");
  });
});
