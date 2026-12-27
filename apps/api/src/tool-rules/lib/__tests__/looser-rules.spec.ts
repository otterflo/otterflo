import { describe, expect, it } from 'vitest';
import { askRules, planningRules, runRules } from '../../../runs/lib/run-modes.js';
import { RUN_MODES } from '../../../runs/lib/run-types.js';
import { TOOL_RULE_VALUES, type ToolRuleValue } from '../../entities/tool-rule.entity.js';
import { looserForPerson, looserToolRule, looserToolRules, type PersonRules, type StoredRule } from '../looser-rules.js';
import { mergeRules } from '../merge-rules.js';
import { offeredToRuns, ruleForTool, ruleKeyOf, rulesTaken, TOOL_CATALOG, webToolRules } from '../tool-catalog.js';

type Rule = ToolRuleValue | null;
const CHOICES: Rule[] = [null, ...TOOL_RULE_VALUES];

describe('a tool rule that lets agents do more', () => {
  it('is one nearer to Allowed, with no rule between Ask and Allowed', () => {
    const pairs = CHOICES.flatMap((before) => CHOICES.filter((after) => looserToolRule(before, after)).map((after) => `${before ?? 'none'} > ${after ?? 'none'}`));
    expect(pairs.sort()).toEqual(['off > ask', 'off > none', 'off > allowed', 'ask > none', 'ask > allowed', 'none > allowed'].sort());
  });

  it('is an Ask for a tool that another rule keeps Off, but not one of your own under the workspace’s Off', () => {
    const looser = (tool: string, before: Partial<PersonRules>, after: Partial<PersonRules>) => looserForPerson(tool, { workspace: {}, personal: {}, ...before }, { workspace: {}, personal: {}, ...after });
    expect(looser('write_file', { workspace: { '*': 'off' } }, { workspace: { '*': 'off', write_file: 'ask' } })).toBe(true);
    expect(looser('write_file', { workspace: { '*': 'off' } }, { workspace: { '*': 'off' }, personal: { write_file: 'ask' } })).toBe(false);
    // Finding files follows reading, the workspace's rule for it or someone's own.
    expect(looser('glob', { workspace: { read: 'off' } }, { workspace: { read: 'off', glob: 'ask' } })).toBe(true);
    expect(looser('glob', { personal: { read: 'off' } }, { workspace: { glob: 'ask' }, personal: { read: 'off' } })).toBe(true);
    expect(looser('glob', { workspace: { read: 'ask' } }, { workspace: { read: 'ask', glob: 'ask' } })).toBe(false);
  });

  it('is a rule that would hold, or run, once another one goes', () => {
    const star = { '*': 'off' as const };
    expect(looserForPerson('write_file', { workspace: { ...star, write_file: 'off' }, personal: {} }, { workspace: star, personal: {} })).toBe(true);
    expect(looserForPerson('write_file', { workspace: star, personal: {} }, { workspace: star, personal: { write_file: 'allowed' } })).toBe(true);
  });

  it('counts for everyone the rule reaches', () => {
    const stored: StoredRule[] = [
      { userId: null, tool: 'read', rule: 'ask' },
      { userId: 'sam', tool: 'read', rule: 'off' },
      { userId: 'dana', tool: 'glob', rule: 'ask' },
    ];
    // Finding files asks everyone already, but Sam's is Off with Sam's reading.
    expect(looserToolRules(stored, { userId: null, tool: 'glob', rule: 'ask' })).toBe(true);
    expect(looserToolRules(stored, { userId: 'dana', tool: 'glob', rule: 'off' })).toBe(false);
    expect(looserToolRules(stored, { userId: 'dana', tool: 'glob', rule: null })).toBe(true);
    expect(looserToolRules(stored, { userId: 'riley', tool: 'glob', rule: 'ask' })).toBe(false);
    expect(looserToolRules([], { userId: null, tool: '*', rule: 'off' })).toBe(false);
    expect(looserToolRules([{ userId: null, tool: '*', rule: 'off' }], { userId: null, tool: '*', rule: 'ask' })).toBe(true);
  });
});

/** Every rule that counts: the workspace's for everything, for reading and for the tool, and someone's own for reading and for the tool. */
interface Case {
  star: Rule;
  read: Rule;
  own: Rule;
  theirRead: Rule;
  theirs: Rule;
}

describe('a tool rule that isn’t looser', () => {
  const RANK: Record<ToolRuleValue, number> = { off: 0, ask: 1, allowed: 2 };
  const catalog = TOOL_CATALOG.map(({ tool, readOnly, follows }) => ({ tool, readOnly, follows }));
  const unknown = [
    { tool: 'crm_lookup', readOnly: true, follows: undefined },
    { tool: 'crm_update', readOnly: false, follows: undefined },
  ];
  // In runs that ask or plan first, only the catalog's tools, and the ones that follow another as the
  // runner looks them up: reading asks in such a run only while `*` allows everything, so it isn't
  // held against a key that takes that away.
  const forRuns = catalog.filter((entry) => offeredToRuns(entry.tool));
  const known = new Map<string, number[]>();
  let places: string[] = [];

  const stored = (tool: string, rules: Case): PersonRules => {
    const named = (list: Array<[string, Rule]>) => Object.fromEntries(list.filter((entry): entry is [string, ToolRuleValue] => entry[1] !== null));
    return { workspace: named([['*', rules.star], ['read', rules.read], ...(rules.own ? [[tool, rules.own] as [string, Rule]] : [])]), personal: named([['read', rules.theirRead], ...(rules.theirs ? [[tool, rules.theirs] as [string, Rule]] : [])]) };
  };

  /** What every tool gets under someone's rules, as the API looks it up and as the runner does, in every mode, in a sandbox and on a Mac, also asking and planning. */
  function gets({ workspace, personal }: PersonRules): number[] {
    const merged = mergeRules(workspace, personal);
    const key = JSON.stringify(Object.entries(merged).sort());
    let ranks = known.get(key);
    if (!ranks) {
      const found: Array<[string, ToolRuleValue]> = RUN_MODES.flatMap((mode) =>
        (['sandbox', 'mac'] as const).flatMap((place) => {
          const run = { ...runRules(mode, merged, place), ...webToolRules(merged) };
          return ([['running', run, [...catalog, ...unknown]], ['asking', askRules(run), forRuns], ['planning', planningRules(run), forRuns]] as const).flatMap(([kind, set, tools]) =>
            tools.flatMap((entry) => [
              ...(kind !== 'running' && entry.follows ? [] : [[`${entry.tool}, ${mode}, ${place}, ${kind}`, ruleForTool(ruleKeyOf(entry.tool), set, entry.readOnly, place)] as [string, ToolRuleValue]]),
              [`${entry.tool}, ${mode}, ${place}, ${kind}, on the runner`, set[entry.tool] ?? (entry.follows ? set[entry.follows] : undefined) ?? set['*'] ?? 'ask'] as [string, ToolRuleValue],
            ]),
          );
        }),
      );
      places = found.map(([where]) => where);
      ranks = found.map(([, rule]) => RANK[rule]);
      known.set(key, ranks);
    }
    return ranks;
  }

  // One of each kind: runs in Auto, asks on a Mac, asks, never asks, always asks, a button, reads, follows reading, another server's.
  it.each(['*', 'read', 'write_file', 'shell', 'delete_file', 'webfetch', 'merge_pull_request', 'fix_file', 'web_search', 'glob', 'skill', 'crm_update'])(
    'opens no tool, in any mode, for anyone: %s',
    (tool) => {
      const takes: Rule[] = [null, ...(tool === '*' ? TOOL_RULE_VALUES : rulesTaken(tool))];
      const only = tool === '*' || tool === 'read' ? [null] : takes;
      const opened: string[] = [];
      let kept = 0;
      const check = (now: Case, change: Partial<Case>) => {
        const before = stored(tool, now);
        const after = stored(tool, { ...now, ...change });
        if (looserForPerson(tool, before, after)) return;
        kept++;
        const [had, has] = [gets(before), gets(after)];
        for (let at = 0; at < has.length; at++) if (has[at]! > had[at]!) opened.push(`${JSON.stringify(now)} with ${JSON.stringify(change)}: ${places[at]}`);
      };
      for (const star of CHOICES)
        for (const read of CHOICES)
          for (const theirRead of CHOICES)
            for (const own of only)
              for (const theirs of only)
                for (const rule of takes) {
                  const now = { star, read, own, theirRead, theirs };
                  if (tool === '*') check(now, { star: rule });
                  else if (tool === 'read') [{ read: rule }, { theirRead: rule }].forEach((change) => check(now, change));
                  else [{ own: rule }, { theirs: rule }].forEach((change) => check(now, change));
                }
      expect(opened.slice(0, 5)).toEqual([]);
      expect(kept).toBeGreaterThan(0);
    },
  );
});
