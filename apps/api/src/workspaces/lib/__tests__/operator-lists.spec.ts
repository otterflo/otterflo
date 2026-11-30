import { describe, expect, it } from 'vitest';
import { listReaches, splitEntries } from '../operator-lists.js';

const ACME = '6f1c3d20-0000-4000-8000-0000000000aa';

describe("the operator's workspace lists", () => {
  it('split into ids and slugs, in lower case, once each', () => {
    expect(splitEntries([ACME.toUpperCase(), ' Acme ', 'salesrevv', '', 'acme', ACME])).toEqual({ ids: [ACME], slugs: ['acme', 'salesrevv'] });
  });

  it('reach every workspace when empty, else only the ones on them', () => {
    expect(listReaches(null, ACME)).toBe(true);
    expect(listReaches(new Set([ACME]), ACME.toUpperCase())).toBe(true);
    expect(listReaches(new Set(), ACME)).toBe(false);
  });
});
