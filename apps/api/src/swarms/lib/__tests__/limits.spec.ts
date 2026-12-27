import { describe, expect, it } from 'vitest';
import { DEFAULT_HELPERS_SETTINGS, type HelpersSettings, helpersPatchProblem, limitsFor, looserHelpers, mergeHelpersSettings, resolveHelpersSettings } from '../limits.js';
import { helperError, isHelperToolError, notBuilt } from '../helper-errors.js';
import { AppError } from '../../../common/lib/errors.js';

describe('helpers settings', () => {
  it('fill in the decided defaults: on, 8 per lead, 4 at once, depth 1, 2 retries, routines 4 and 2, plans allowed', () => {
    expect(resolveHelpersSettings(null)).toEqual({
      enabled: true,
      maxPerLead: 8,
      maxAtOnce: 4,
      maxDepth: 1,
      retries: 2,
      routines: { maxPerLead: 4, maxAtOnce: 2 },
      plans: 'allowed',
    });
    expect(resolveHelpersSettings({ maxPerLead: 50, routines: { maxAtOnce: 3 } })).toMatchObject({ maxPerLead: 50, routines: { maxPerLead: 4, maxAtOnce: 3 } });
    // A stored value out of range (an older build's) is ignored.
    expect(resolveHelpersSettings({ maxAtOnce: 99 }).maxAtOnce).toBe(4);
  });

  it('answer values above a column’s most in plain words', () => {
    expect(helpersPatchProblem({ maxPerLead: 50, maxAtOnce: 16, maxDepth: 2, retries: 5 })).toBeNull();
    expect(helpersPatchProblem({ maxPerLead: 51 })).toBe('helpers.maxPerLead can be at most 50.');
    expect(helpersPatchProblem({ maxAtOnce: 17 })).toBe('helpers.maxAtOnce can be at most 16.');
    expect(helpersPatchProblem({ maxDepth: 3 })).toBe('helpers.maxDepth can be at most 2.');
    expect(helpersPatchProblem({ retries: 6 })).toBe('helpers.retries can be at most 5.');
    expect(helpersPatchProblem({ maxAtOnce: 0 })).toBe('helpers.maxAtOnce must be at least 1.');
    expect(helpersPatchProblem({ routines: { maxPerLead: 51 } })).toBe('helpers.routines.maxPerLead can be at most 50.');
    expect(helpersPatchProblem({ retries: 1.5 })).toBe('helpers.retries must be a whole number.');
    expect(helpersPatchProblem({ plans: 'sometimes' as never })).toBe('helpers.plans must be allowed or off.');
  });

  it('merge a change over what is stored: null takes a value back to its default, and helpers: null all of them', () => {
    const stored = mergeHelpersSettings(null, { maxPerLead: 20, routines: { maxAtOnce: 3 }, plans: 'off' });
    expect(stored).toEqual({ maxPerLead: 20, routines: { maxAtOnce: 3 }, plans: 'off' });
    expect(mergeHelpersSettings(stored, { maxPerLead: null, routines: { maxAtOnce: null } })).toEqual({ plans: 'off' });
    expect(mergeHelpersSettings(stored, { plans: null, maxPerLead: null, routines: null })).toBeNull();
    expect(mergeHelpersSettings(stored, null)).toBeNull();
  });

  it('let runs start more with any one limit higher, helpers on, or their plans allowed; never with one lower', () => {
    const settings = DEFAULT_HELPERS_SETTINGS;
    const more: HelpersSettings[] = [
      { ...settings, maxPerLead: 9 },
      { ...settings, maxAtOnce: 5 },
      { ...settings, maxDepth: 2 },
      { ...settings, retries: 3 },
      { ...settings, routines: { ...settings.routines, maxPerLead: 5 } },
      { ...settings, routines: { ...settings.routines, maxAtOnce: 3 } },
    ];
    for (const one of more) {
      expect([one, looserHelpers(settings, one), looserHelpers(one, settings)]).toEqual([one, true, false]);
      // One higher counts, whatever is lower beside it.
      expect(looserHelpers(settings, { ...one, enabled: false, plans: 'off' })).toBe(true);
    }
    for (const less of [{ ...settings, enabled: false }, { ...settings, plans: 'off' as const }]) expect([less, looserHelpers(settings, less), looserHelpers(less, settings)]).toEqual([less, false, true]);
    expect(looserHelpers(settings, settings)).toBe(false);
  });

  it("give a routine-led tree the routines' limits, never above the workspace's, and its routine's maxHelpers", () => {
    const settings = { ...DEFAULT_HELPERS_SETTINGS, maxAtOnce: 1 };
    expect(limitsFor(settings, { routine: false })).toEqual({ maxPerLead: 8, maxAtOnce: 1, maxDepth: 1, retries: 2 });
    expect(limitsFor(settings, { routine: true })).toEqual({ maxPerLead: 4, maxAtOnce: 1, maxDepth: 1, retries: 2 });
    expect(limitsFor(DEFAULT_HELPERS_SETTINGS, { routine: true, routineMaxHelpers: 0 }).maxPerLead).toBe(0);
    expect(limitsFor(DEFAULT_HELPERS_SETTINGS, { routine: true, routineMaxHelpers: 10 }).maxPerLead).toBe(4);
  });
});

describe('helper errors', () => {
  it('carry the contract’s codes, with a status for REST', () => {
    const error = helperError('scope_overlap', '/Marketing/copy is MKT-14’s until it ends.');
    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe('scope_overlap');
    expect(error.getStatus()).toBe(409);
    expect(helperError('helpers_off', 'Off.').getStatus()).toBe(403);
    expect(helperError('not_found', 'No.').getStatus()).toBe(404);
    expect(isHelperToolError(error)).toBe(true);
    expect(isHelperToolError(new AppError('budget_spent', 'Spent.', 403))).toBe(true);
    expect(isHelperToolError(new AppError('conflict', 'Busy.', 409))).toBe(false);
    expect(notBuilt('Starting agents from a run').message).toBe("Starting agents from a run isn't built on this server yet.");
  });
});
