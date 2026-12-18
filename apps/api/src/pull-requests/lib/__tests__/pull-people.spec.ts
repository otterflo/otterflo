import { describe, expect, it } from 'vitest';
import { nameOf, personOf } from '../pull-people.js';

const members = new Map([['alexmorgan', { userId: 'u-alex', name: 'Alex Morgan' }]]);

describe('people on a pull request (contracts/pull-request-review.md, "PullPerson")', () => {
  it('names a linked member by their Otterflo name, others by GitHub, and any bot as a bot', () => {
    expect(personOf({ login: 'AlexMorgan', name: 'A. M.', avatarUrl: 'https://avatars.example/1' }, { members })).toEqual({
      login: 'AlexMorgan',
      name: 'Alex Morgan',
      avatarUrl: 'https://avatars.example/1',
      kind: 'person',
      otterflo: { userId: 'u-alex', name: 'Alex Morgan' },
      agent: null,
    });
    expect(personOf({ login: 'sam-taylor', name: 'Sam Taylor' }, { members })).toMatchObject({ kind: 'person', name: 'Sam Taylor', otterflo: null });
    expect(personOf({ login: 'dependabot[bot]' }, { members })).toMatchObject({ kind: 'bot', otterflo: null });
    expect(personOf(null, { members })).toBeNull();
  });

  it("names the App's comments from Otterflo's record: an agent for its person, or a person via Otterflo", () => {
    const agent = personOf({ login: 'otterflo[bot]' }, { members }, { actedAs: 'app', user: null, agent: { id: 'claude-code', name: 'Claude Code' }, runPerson: { userId: 'u-alex', name: 'Alex Morgan' } });
    expect(agent).toMatchObject({ kind: 'agent', name: 'Otterflo for Alex', agent: { name: 'Claude Code' }, otterflo: { userId: 'u-alex' } });
    const via = personOf({ login: 'otterflo[bot]' }, { members }, { actedAs: 'app', user: { userId: 'u-dana', name: 'Dana Brooks' }, agent: null, runPerson: null });
    expect(via).toMatchObject({ kind: 'via_otterflo', name: 'Dana Brooks via Otterflo', otterflo: { userId: 'u-dana' } });
    expect(nameOf(via)).toBe('Dana Brooks');
    // Without the record, the footer counts for nothing: it is the App's bot.
    expect(personOf({ login: 'otterflo[bot]' }, { members })?.kind).toBe('bot');
  });
});
