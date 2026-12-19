import { describe, expect, it } from 'vitest';
import { type LookupSwitch, lookupOn, parseTarget, teamCategoryOn, teamLookupOn, workspaceOn } from '../switches.js';

const TEAM = '6b1e0000-0000-4000-8000-000000000001';
const row = (teamId: string | null, target: string, on: boolean): LookupSwitch => ({ teamId, target, on, answeredByAccountId: null, setBy: null, setAt: null });
const socialSearch = { id: 'social_search', category: 'social' };
const companyLookup = { id: 'company_lookup', category: 'lead_gen' };

describe('lookup switches (contracts/lookups.md, "Which lookups a caller has")', () => {
  it('is on with no row', () => {
    expect(workspaceOn([], socialSearch)).toBe(true);
    expect(lookupOn([], socialSearch, TEAM)).toBe(true);
  });

  it("turns a lookup off at the workspace by its category's switch or its own", () => {
    expect(workspaceOn([row(null, 'category:social', false)], socialSearch)).toBe(false);
    expect(workspaceOn([row(null, 'lookup:social_search', false)], socialSearch)).toBe(false);
    expect(workspaceOn([row(null, 'lookup:social_search', false)], companyLookup)).toBe(true);
    // A lookup's own switch on doesn't open an off category.
    expect(workspaceOn([row(null, 'category:social', false), row(null, 'lookup:social_search', true)], socialSearch)).toBe(false);
  });

  it("takes a team's most specific row: lookup, then category, then all", () => {
    const all = [row(TEAM, 'all', false)];
    expect(teamLookupOn(all, TEAM, socialSearch)).toBe(false);
    expect(teamCategoryOn(all, TEAM, 'social')).toBe(false);
    const category = [...all, row(TEAM, 'category:social', true)];
    expect(teamLookupOn(category, TEAM, socialSearch)).toBe(true);
    expect(teamLookupOn(category, TEAM, companyLookup)).toBe(false);
    const lookup = [...category, row(TEAM, 'lookup:social_search', false)];
    expect(teamLookupOn(lookup, TEAM, socialSearch)).toBe(false);
    // Another team's rows say nothing about this one.
    expect(teamLookupOn([row('another', 'all', false)], TEAM, socialSearch)).toBe(true);
  });

  it("never lets a team turn on what the workspace turned off; a caller without a team follows the workspace", () => {
    const switches = [row(null, 'category:social', false), row(TEAM, 'category:social', true)];
    expect(lookupOn(switches, socialSearch, TEAM)).toBe(false);
    expect(lookupOn([row(TEAM, 'all', false)], socialSearch, null)).toBe(true);
    expect(lookupOn([row(TEAM, 'all', false)], socialSearch, TEAM)).toBe(false);
  });

  it('reads a route\'s target', () => {
    expect(parseTarget('all')).toEqual({ kind: 'all' });
    expect(parseTarget('category:social')).toEqual({ kind: 'category', id: 'social' });
    expect(parseTarget('lookup:company_lookup')).toEqual({ kind: 'lookup', id: 'company_lookup' });
    expect(parseTarget('lookup:')).toBeNull();
    expect(parseTarget('team:x')).toBeNull();
    expect(parseTarget("category:a'; DROP")).toBeNull();
  });
});
