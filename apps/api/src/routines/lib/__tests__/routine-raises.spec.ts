import { describe, expect, it } from 'vitest';
import { type Allowance, leastOf, type Raise, raiseCard, raisesBetween, readsTheSame, secondCard, unaskedRaise, unaskedSecond } from '../routine-raises.js';

const was: Allowance = { mode: 'accept_edits', planFirst: false, maxCostCents: 200, maxMinutes: 10, maxRunsPerDay: 5 };
const kinds = (now: Partial<Allowance>) => raisesBetween(was, { ...was, ...now }).map((raise) => raise.kind);

describe('what a change gives a routine more of', () => {
  it('is a higher mode, budget or number of runs a day, never less of one or the same', () => {
    expect(kinds({ mode: 'auto' })).toEqual(['mode']);
    expect(kinds({ maxCostCents: 201 })).toEqual(['cost']);
    expect(kinds({ maxMinutes: 11 })).toEqual(['minutes']);
    expect(kinds({ maxRunsPerDay: 6 })).toEqual(['runs']);
    expect(kinds({})).toEqual([]);
    expect(kinds({ mode: 'ask_before_changes', maxCostCents: 100, maxMinutes: 5, maxRunsPerDay: 1 })).toEqual([]);
    // Less of one pays for nothing.
    expect(raisesBetween(was, { ...was, mode: 'full_access', maxCostCents: 1000, maxMinutes: 5, maxRunsPerDay: 24 })).toEqual([
      { kind: 'mode', from: 'Accept edits', to: 'Full access' },
      { kind: 'cost', from: '$2.00', to: '$10.00' },
      { kind: 'runs', from: '5', to: '24' },
    ]);
  });

  it('is also a routine whose runs stop planning first', () => {
    expect(raisesBetween({ ...was, planFirst: true }, was)).toEqual([{ kind: 'plan' }]);
    expect(kinds({ planFirst: true })).toEqual([]);
  });
});

describe('two routines of the same name', () => {
  it('are held against the least of each thing they have', () => {
    const often: Allowance = { mode: 'auto', planFirst: false, maxCostCents: 1000, maxMinutes: 60, maxRunsPerDay: 24 };
    expect(leastOf([often, was, { ...often, planFirst: true, maxMinutes: 5 }])).toEqual({ mode: 'accept_edits', planFirst: true, maxCostCents: 200, maxMinutes: 5, maxRunsPerDay: 5 });
    expect(leastOf([often])).toEqual(often);
  });

  it('are those whose names read the same', () => {
    for (const name of ['weekly bug digest', ' Weekly  bug\u00a0digest ', 'Weekly bug\u200b digest', 'Ｗeekly bug digest']) expect(readsTheSame('Weekly bug digest', name), name).toBe(true);
    // Fillers, joiners, variation selectors, a control, a new line's and Braille's blank: nobody sees any of them.
    for (const unseen of ['\u3164', '\u115f', '\u034f', '\ufe0f', '\u{e0100}', '\u180b', '\ufeff', '\u00ad', '\u0007', ' \u3164 ', ' \u0007 ', '\u0085', '\u2028', '\u2800']) {
      expect(readsTheSame('Weekly bug digest', `Weekly bug digest${unseen}`), JSON.stringify(unseen)).toBe(true);
      expect(readsTheSame('Weekly bug digest', `Weekly bug ${unseen}digest`), JSON.stringify(unseen)).toBe(true);
    }
    expect(readsTheSame('Weekly bug digest', 'Week\ufe0fly\u2800bug\u0085digest')).toBe(true);
    for (const name of ['Weekly bugs digest', 'Weekly bug digest 2', 'Weeklybug digest', '']) expect(readsTheSame('Weekly bug digest', name), name).toBe(false);
  });
});

describe("a raise's card", () => {
  const paused: Raise = { kind: 'resume', pausedBy: 'Dana Brooks' };
  const more = raisesBetween(was, { ...was, mode: 'auto', maxRunsPerDay: 24 });

  it('names the routine, and says what changes from what to what', () => {
    expect(raiseCard('Otterflo', 'Weekly bug digest', raisesBetween(was, { ...was, maxRunsPerDay: 24 }))).toEqual({
      title: 'Raise the limits of “Weekly bug digest”',
      details: 'Otterflo wants to raise its runs a day from 5 to 24.',
    });
    expect(raiseCard('Otterflo', 'Weekly bug digest', raisesBetween(was, { ...was, mode: 'auto', maxCostCents: 1000, maxMinutes: 30, maxRunsPerDay: 24 }), ['instructions', 'triggers']).details).toBe(
      'Otterflo wants to raise its mode from Accept edits to Auto, budget from $2.00 to $10.00 a run, time from 10 to 30 minutes a run and runs a day from 5 to 24. It also changes its instructions and triggers.',
    );
    expect(raiseCard("Claude Code on Alex's Mac", 'Weekly bug digest', [paused])).toEqual({
      title: 'Resume “Weekly bug digest”',
      details: "Claude Code on Alex's Mac wants to resume it. Dana Brooks paused it.",
    });
    expect(raiseCard('Otterflo', 'Weekly bug digest', [...more, paused])).toEqual({
      title: 'Resume “Weekly bug digest” with higher limits',
      details: 'Otterflo wants to raise its mode from Accept edits to Auto and runs a day from 5 to 24, and resume it. Dana Brooks paused it.',
    });
  });

  it('says of a second routine with the same name what it has more of, and who paused the first', () => {
    expect(secondCard('Otterflo', 'Weekly bug digest', [...more, paused])).toEqual({
      title: 'Make another “Weekly bug digest”',
      details: 'Otterflo wants a second one with more: mode from Accept edits to Auto and runs a day from 5 to 24. Dana Brooks paused the first.',
    });
    expect(secondCard('Otterflo', 'Weekly bug digest', [paused]).details).toBe('Otterflo wants a second one. Dana Brooks paused the first.');
    expect(secondCard('Otterflo', 'Weekly bug digest', [{ kind: 'plan' }]).details).toBe('Otterflo wants a second one with no plan first.');
    expect(secondCard('Otterflo', 'Weekly bug digest', [{ kind: 'plan' }, ...more]).details).toBe(
      'Otterflo wants a second one with more: mode from Accept edits to Auto, runs a day from 5 to 24 and no plan first.',
    );
  });

  it('says so of one more than two, too', () => {
    expect(secondCard('Otterflo', 'Weekly bug digest', [...more, paused], 2).details).toBe(
      'Otterflo wants another one with more: mode from Accept edits to Auto and runs a day from 5 to 24. Dana Brooks paused one of the others.',
    );
  });

  it('fits a card with every raise whole, whatever the names are', () => {
    const everything = raisesBetween(
      { mode: 'ask_before_changes', planFirst: true, maxCostCents: 99_999, maxMinutes: 1439, maxRunsPerDay: 287 },
      { mode: 'full_access', planFirst: false, maxCostCents: 100_000, maxMinutes: 1440, maxRunsPerDay: 288 },
    );
    const agent = "Claude Code on Alex's MacBook Pro, the one at home";
    const routine = `“${'Digest '.repeat(20)}”\n\u202Etsegid`;
    const long: Raise = { kind: 'resume', pausedBy: 'Maximiliana Featherstonehaugh-Cholmondeley' };
    const words = 'mode from Ask before changes to Full access, budget from $999.99 to $1000.00 a run, time from 1439 to 1440 minutes a run';
    // Only a second routine can lose its plan first: update_routine has no word for it.
    const raised = raiseCard(agent, routine, [...everything.filter((raise) => raise.kind !== 'plan'), long], ['instructions']);
    expect(raised.title).toMatch(/^Resume “"Digest Digest .+…” with higher limits$/);
    expect(raised.details).toMatch(/^Claude .*… wants to raise its /);
    expect(raised.details).toContain(`${words} and runs a day from 287 to 288, and resume it. Maximiliana `);
    expect(raised.details).toMatch(/… paused it\.$/);
    const second = secondCard(agent, routine, [...everything, long]);
    expect(second.title).toMatch(/^Make another “"Digest Digest .+…”$/);
    expect(second.details).toMatch(/^Claude … wants a second one /);
    expect(second.details).toContain(`with more: ${words}, runs a day from 287 to 288 and no plan first. Maximiliana`);
    expect(second.details).toMatch(/… paused the first\.$/);
    const third = secondCard(agent, routine, [...everything, long], 2);
    expect(third.details).toMatch(/^.+… wants another one .+ and no plan first\. .+… paused one of the others\.$/);
    for (const { title, details } of [raised, second, third]) {
      expect(Array.from(title).length).toBeLessThanOrEqual(80);
      expect(Array.from(details).length).toBeLessThanOrEqual(240);
    }
    // A name that fits stays whole.
    expect(raiseCard('Otterflo', 'Digest', [{ kind: 'resume', pausedBy: 'Christopher Anderson-Whitaker' }]).details).toBe('Otterflo wants to resume it. Christopher Anderson-Whitaker paused it.');
  });

  it('tells an agent that nobody was asked about what its change raises by now', () => {
    expect(unaskedRaise([...more, paused])).toBe(
      'This routine changed meanwhile: now this would also raise its mode from Accept edits to Auto and runs a day from 5 to 24, and resume it, and nobody was asked about that. Call update_routine again to ask.',
    );
  });

  it('tells it the same of another routine with a name there is', () => {
    expect(unaskedSecond(more)).toBe(
      'There is a routine with this name by now, and nobody was asked about another one with more: mode from Accept edits to Auto and runs a day from 5 to 24. Call create_routine again to ask.',
    );
    expect(unaskedSecond([paused])).toBe('There is a routine with this name by now, which another person paused, and nobody was asked about another one. Call create_routine again to ask.');
  });
});
