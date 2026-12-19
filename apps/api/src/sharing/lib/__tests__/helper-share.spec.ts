import { describe, expect, it } from 'vitest';
import { type ChatUsed, hiddenFrom, listWords, type PersonHidden, shareCheckOf, shareWords, teamShare } from '../helper-share.js';
import { readerFor, type TeamRoot, withMyFiles } from '../hidden-parts.js';
import { type AccountFacts, pluginReaderFor } from '../plugin-uses.js';
import type { SourceReader } from '../source-uses.js';

const GENERAL = '00000000-0000-4000-8000-0000000000a1';
const SALES = '00000000-0000-4000-8000-0000000000a2';
const FINANCE = '00000000-0000-4000-8000-0000000000a3';
const ALEX_FILES = '00000000-0000-8000-8000-0000000000f1';
const teams: TeamRoot[] = [
  { id: 't-general', name: 'General', key: 'GEN', rootId: GENERAL },
  { id: 't-sales', name: 'Sales', key: 'SAL', rootId: SALES },
  { id: 't-finance', name: 'Finance', key: 'FIN', rootId: FINANCE },
];
const accounts: AccountFacts[] = [
  { id: 'acc-sam', name: "Sam's Email", handle: 'sam@acme.example', ownerKind: 'person', ownerUserId: 'u-sam', teamIds: [], general: false },
  { id: 'acc-slack', name: 'Acme Slack', handle: 'Acme', ownerKind: 'workspace', ownerUserId: null, teamIds: ['t-general'], general: true },
];
/** A reader of data sources who may see the Customers source as it was seen, or not. */
const sourcesSeen = (canSee: boolean): SourceReader => ({ canSee: () => canSee, nameOf: () => 'Customers' });
const named = (reader: ReturnType<typeof readerFor>) => (rootId: string) => (teams.some((team) => team.rootId === rootId) ? `/${reader.nameOf(rootId)}` : reader.nameOf(rootId));

/** What a person couldn't open of what the chat used. */
function person(userId: string, opens: { all?: boolean; roots?: string[]; teamIds?: string[]; seesSources?: boolean }, used: ChatUsed): PersonHidden {
  const roots = withMyFiles(readerFor(teams, { all: !!opens.all, roots: new Set(opens.roots ?? []) }), { own: userId === 'u-alex' ? ALEX_FILES : null, names: new Map([[ALEX_FILES, 'Alex Morgan']]) });
  return hiddenFrom(
    used,
    {
      roots,
      sources: sourcesSeen(opens.seesSources ?? true),
      plugins: pluginReaderFor(accounts, { userId, manager: !!opens.all, teamIds: new Set(opens.teamIds ?? ['t-general']) }),
    },
    named(roots),
  );
}

describe('the share-check before a chat run starts agents', () => {
  // A private chat of Alex's that read /Finance, Alex's own files and Sam's Gmail, and looked at Customers.
  const used: ChatUsed = {
    roots: [GENERAL, FINANCE, ALEX_FILES],
    looks: [[{ sourceId: 's-customers', audienceId: null, levelsId: 'l-1' }]],
    accounts: ['acc-sam', 'acc-slack'],
  };

  it('names what each person who will see the tasks could not open: folders, My files, data sources and accounts', () => {
    expect(person('u-dana', { roots: [GENERAL, SALES], teamIds: ['t-general', 't-sales'] }, used)).toEqual({
      folders: ['/Finance', "Alex Morgan's files"],
      listed: [],
      dataSources: [],
      plugins: ["Sam's Email"],
    });
    // An admin opens every team folder, but not someone's My files or own account, nor a source more openly than their audience.
    expect(person('u-jordan', { all: true, seesSources: false }, used)).toEqual({ folders: ["Alex Morgan's files"], listed: [], dataSources: ['Customers'], plugins: ["Sam's Email"] });
    // Sam can open Finance; Alex's files are Alex's alone.
    expect(person('u-sam', { roots: [GENERAL, SALES, FINANCE], teamIds: ['t-general', 't-sales'] }, used)).toEqual({ folders: ["Alex Morgan's files"], listed: [], dataSources: [], plugins: [] });
  });

  it('always asks when anything is hidden from anyone on a team, and says what and to whom', () => {
    const sales = teamShare({ teamId: 't-sales', name: 'Sales', tasks: 3 }, [
      { folders: [], dataSources: [], plugins: [] },
      { folders: ['/Finance'], dataSources: [], plugins: ["Sam's Email"] },
      { folders: ['/Finance'], dataSources: [], plugins: [] },
    ]);
    expect(sales).toEqual({ teamId: 't-sales', name: 'Sales', tasks: 3, people: 2, folders: ['/Finance'], listed: [], dataSources: [], plugins: ["Sam's Email"] });
    const check = shareCheckOf([sales]);
    expect(check.ask).toBe(true);
    expect(check.words).toBe('This chat used /Finance and Sam\'s Email, which some of Sales can\'t open. Everyone on Sales will see these 3 tasks and what the subagents do on them.');
  });

  it('follows the call\'s rule when nothing is hidden from anyone', () => {
    const everyone = teamShare({ teamId: 't-sales', name: 'Sales', tasks: 1 }, [{ folders: [], dataSources: [], plugins: [] }]);
    expect(everyone).toBeNull();
    expect(shareCheckOf([everyone])).toEqual({ ask: false, teams: [], words: null });
    expect(shareCheckOf([])).toEqual({ ask: false, teams: [], words: null });
  });

  it('words one task, several teams and long lists plainly', () => {
    const one = { teamId: 't-sales', name: 'Sales', tasks: 1, people: 1, folders: ["this chat's files"], listed: [], dataSources: [], plugins: [] };
    expect(shareWords([one])).toBe("This chat used this chat's files, which some of Sales can't open. Everyone on Sales will see this task and what the subagent does on it.");
    const two = { teamId: 't-finance', name: 'Finance', tasks: 2, people: 4, folders: ['/Sales'], listed: [], dataSources: ['Customers'], plugins: ['Acme', 'sam@acme.example'] };
    expect(shareWords([one, two])).toBe(
      "This chat used this chat's files, /Sales, Customers, Acme and 1 more, which some of Sales and Finance can't open. Everyone on Sales and Finance will see these 3 tasks and what the subagents do on them.",
    );
    expect(listWords([])).toBe('');
    expect(listWords(['A'])).toBe('A');
    expect(listWords(['A', 'B', 'C'])).toBe('A, B and C');
  });

  describe('folders the chat only listed (its workspace map)', () => {
    // A private chat of Alex's: its map listed every team folder Alex opens; it read only General.
    const listedOnly: ChatUsed = { roots: [GENERAL, SALES, FINANCE], listed: new Set([SALES, FINANCE]), looks: [], accounts: [] };

    it('still counts them, and tells them apart from what the chat used', () => {
      // Dana opens General and Finance: Sales is hidden from her, though the chat only listed it.
      expect(person('u-dana', { roots: [GENERAL, FINANCE], teamIds: ['t-general', 't-finance'] }, listedOnly)).toEqual({
        folders: ['/Sales'],
        listed: ['/Sales'],
        dataSources: [],
        plugins: [],
      });
      // A folder the chat both listed and used isn't listed only: the caller leaves it out of `listed`.
      expect(person('u-dana', { roots: [GENERAL], teamIds: ['t-general'] }, { ...listedOnly, listed: new Set([SALES]) })).toEqual({
        folders: ['/Sales', '/Finance'],
        listed: ['/Sales'],
        dataSources: [],
        plugins: [],
      });
      // Someone who opens everything it listed: nothing hidden, nothing to say.
      expect(person('u-jordan', { all: true }, listedOnly)).toEqual({ folders: [], listed: [], dataSources: [], plugins: [] });
    });

    it('says plainly that the chat listed the workspace\'s folders when that is all it holds against the team', () => {
      const sales = teamShare({ teamId: 't-sales', name: 'Sales', tasks: 1 }, [
        { folders: ['/Finance'], listed: ['/Finance'], dataSources: [], plugins: [] },
        { folders: [], listed: [], dataSources: [], plugins: [] },
      ]);
      expect(sales).toEqual({ teamId: 't-sales', name: 'Sales', tasks: 1, people: 1, folders: ['/Finance'], listed: ['/Finance'], dataSources: [], plugins: [] });
      // The strict rule holds: it always asks.
      expect(shareCheckOf([sales])).toEqual({
        ask: true,
        teams: [sales],
        words: "This chat listed the workspace's folders, including some Sales can't open. Everyone on Sales will see this task and what the subagent does on it.",
      });
      const finance = { teamId: 't-finance', name: 'Finance', tasks: 2, people: 3, folders: ['/Sales', '/Legal'], listed: ['/Sales', '/Legal'], dataSources: [], plugins: [] };
      expect(shareWords([sales!, finance])).toBe(
        "This chat listed the workspace's folders, including some Sales and Finance can't open. Everyone on Sales and Finance will see these 3 tasks and what the subagents do on them.",
      );
    });

    it('names what the chat used, then says it listed more, when it holds both', () => {
      const used = { teamId: 't-sales', name: 'Sales', tasks: 3, people: 2, folders: ['/Finance', '/Legal'], listed: ['/Legal'], dataSources: [], plugins: ['sam@acme.example'] };
      expect(shareWords([used])).toBe(
        "This chat used /Finance and sam@acme.example, which some of Sales can't open, and listed the workspace's folders, including others they can't open. Everyone on Sales will see these 3 tasks and what the subagents do on them.",
      );
      // A data source or an account alone is a use, never a listing.
      const looked = { teamId: 't-sales', name: 'Sales', tasks: 1, people: 1, folders: ['/Legal'], listed: ['/Legal'], dataSources: ['Customers'], plugins: [] };
      expect(shareWords([looked])).toBe(
        "This chat used Customers, which some of Sales can't open, and listed the workspace's folders, including others they can't open. Everyone on Sales will see this task and what the subagent does on it.",
      );
      // A folder another team's people can't open because the chat used it is named, whatever another team's listing.
      const other = { teamId: 't-finance', name: 'Finance', tasks: 1, people: 1, folders: ['/Marketing'], listed: [], dataSources: [], plugins: [] };
      expect(shareWords([{ ...looked, dataSources: [] }, other])).toBe(
        "This chat used /Marketing, which some of Sales and Finance can't open, and listed the workspace's folders, including others they can't open. Everyone on Sales and Finance will see these 2 tasks and what the subagents do on them.",
      );
    });
  });
});
