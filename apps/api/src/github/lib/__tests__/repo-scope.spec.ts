import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isInsideScope, nameKey, outsideScope, repoScope, scopeNames } from '../repo-scope.js';

// The cases the runner's tests read too (apps/runner/src/repo_scope.rs): the git proxies and this
// API's check of a push decide alike which files are inside a helper's scope.
const cases = JSON.parse(readFileSync(new URL('../../../../../runner/src/testdata/repo-scope.json', import.meta.url), 'utf8')) as {
  inside: Array<{ path: string; scope: string; inside: boolean }>;
  repoScope: Array<{ write: string[]; repo: string; scope: string[] | null }>;
};

describe("inside a helper's scope in a repo, as the runner decides it", () => {
  it('has the shared cases', () => {
    expect(cases.inside.length).toBeGreaterThan(40);
    expect(cases.repoScope.length).toBeGreaterThan(20);
  });

  it.each(cases.inside.map((one) => [one.path, one.scope, one.inside] as const))('%j inside %j: %s', (path, scope, inside) => {
    expect(isInsideScope(path, scope)).toBe(inside);
  });

  it.each(cases.repoScope.map((one) => [one.write, one.repo, one.scope] as const))('%j in the repo at %j: %j', (write, repo, scope) => {
    expect(repoScope(write, repo)).toEqual(scope);
  });
});

describe('the rule', () => {
  it('reads names with nothing decoded or resolved', () => {
    expect(scopeNames('./src//pricing/')).toEqual(['src', 'pricing']);
    expect(scopeNames('src/../app.ts')).toBeNull();
    expect(scopeNames('src%2F..%2Fapp.ts')).toBeNull();
    expect(scopeNames('src\\app.ts')).toBeNull();
    expect(scopeNames('')).toEqual([]);
  });

  it('keys names as the workspace does', () => {
    expect(nameKey('Plan.md')).toBe(nameKey('plan.MD'));
    expect(nameKey('café')).toBe(nameKey('Café'));
    expect(nameKey('ΣΟΦΟΣ')).toBe('σοφος');
    expect(nameKey('Straße')).toBe(nameKey('STRASSE'));
    expect(nameKey('pricing')).not.toBe(nameKey('pricing-old'));
  });

  it('lists the files outside, in their order', () => {
    const files = ['src/pricing/table.tsx', 'README.md', './src/Pricing/copy.md', 'src/pricing/../app.ts', 'docs/pricing.md'];
    expect(outsideScope(files, ['src/pricing', 'docs/pricing.md'])).toEqual(['README.md', 'src/pricing/../app.ts']);
    expect(outsideScope(files, [])).toEqual(files);
  });
});
