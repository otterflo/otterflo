import { describe, expect, it } from 'vitest';
import { countsOf, DATABASE_COUNTS, GITHUB_COUNTS } from '../catalog-counts.js';

describe("a catalog entry's counts (contracts/plugins.md, \"The catalog\")", () => {
  it("counts a provider's APIs that read and that change something", () => {
    const apis = [
      { provider: 'notion', writes: 'never' as const },
      { provider: 'notion', writes: 'never' as const },
      { provider: 'notion', writes: 'always' as const },
      { provider: 'notion', writes: 'sometimes' as const },
      { provider: 'sample-app', writes: 'never' as const },
    ];
    expect(countsOf(apis, 'notion', 0)).toEqual({ reads: 2, changes: 2, triggers: 0 });
    expect(countsOf(apis, 'sample-app', 1)).toEqual({ reads: 1, changes: 0, triggers: 1 });
    expect(countsOf([{ provider: 'imap', writes: false }, { provider: 'imap', writes: true }], 'imap', 0)).toEqual({ reads: 1, changes: 1, triggers: 0 });
  });

  it("gives GitHub's and a database's from their tools", () => {
    expect(GITHUB_COUNTS).toEqual({ reads: 3, changes: 4, triggers: 2 });
    expect(DATABASE_COUNTS).toEqual({ reads: 3, changes: 0, triggers: 0 });
  });
});
