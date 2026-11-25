import { describe, expect, it } from 'vitest';
import { isReservedSlug, RESERVED_SLUGS, SLUG_REGEX, slugify, slugProblem, slugRuleProblem, withSuffix } from '../slug.js';

const FERNWAY = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const HARBOR = '7d3f1a52-1c9e-4b7a-8f20-5e6d4c3b2a10';

describe('slug rules', () => {
  it('takes 1 to 48 lowercase letters, digits and dashes, starting and ending with a letter or digit', () => {
    for (const slug of ['a', 'fernway', 'fernway-hq', 'q4', '1', 'a'.repeat(48)]) expect(SLUG_REGEX.test(slug), slug).toBe(true);
    for (const slug of ['', '-a', 'a-', 'Fernway', 'fern way', 'fern_way', 'a'.repeat(49), 'café']) expect(SLUG_REGEX.test(slug), slug).toBe(false);
  });

  it('reserves the app’s own names and the public pages’ domains', () => {
    for (const slug of ['admin', 'api', 'app', 'apps', 'assets', 'auth', 'billing', 'blog', 'docs', 'help', 'invite', 'login', 'mail', 'new', 'otterflo', 'settings', 'signin', 'signup', 'static', 'status', 'support', 'w', 'www', 'workspaces']) {
      expect(isReservedSlug(slug), slug).toBe(true);
    }
    // The address check's own path.
    expect(isReservedSlug('check')).toBe(true);
    expect(isReservedSlug('fernway')).toBe(false);
    expect(isReservedSlug('admin-team')).toBe(false);
    for (const slug of RESERVED_SLUGS) expect(SLUG_REGEX.test(slug), slug).toBe(true);
  });

  it('says why a slug breaks the rules', () => {
    expect(slugRuleProblem('fernway')).toBeNull();
    expect(slugRuleProblem('Fernway')).toBe('invalid');
    expect(slugRuleProblem('settings')).toBe('reserved');
  });

  it("says why a workspace can't take a slug, given who has or had it", () => {
    // Nobody has it.
    expect(slugProblem('fernway', null)).toBeNull();
    expect(slugProblem('fernway', null, FERNWAY)).toBeNull();
    // Another workspace has it now or had it before.
    expect(slugProblem('harbor', HARBOR)).toBe('taken');
    expect(slugProblem('harbor', HARBOR, FERNWAY)).toBe('taken');
    // Its own, now or before, case aside.
    expect(slugProblem('fernway-hq', FERNWAY, FERNWAY.toUpperCase())).toBeNull();
    // Reserved, unless it is the workspace's own from before the rules.
    expect(slugProblem('admin', null)).toBe('reserved');
    expect(slugProblem('admin', null, FERNWAY)).toBe('reserved');
    expect(slugProblem('admin', HARBOR, FERNWAY)).toBe('reserved');
    expect(slugProblem('admin', FERNWAY, FERNWAY)).toBeNull();
    // Rules first.
    expect(slugProblem('Not A Slug', null, FERNWAY)).toBe('invalid');
    expect(slugProblem('-x', FERNWAY, FERNWAY)).toBe('invalid');
  });
});

describe('slugs made from names', () => {
  it('makes a slug of at most 40 characters from a name', () => {
    expect(slugify('Café Northwind & Co!')).toBe('cafe-northwind-co');
    expect(slugify('!!!')).toBe('workspace');
    expect(slugify('東京')).toBe('workspace');
    expect(slugify('word '.repeat(15))).toBe('word-'.repeat(8).slice(0, -1));
    expect(SLUG_REGEX.test(slugify('x'.repeat(100)))).toBe(true);
  });

  it('adds a short suffix that keeps it a slug', () => {
    expect(withSuffix('northwind')).toMatch(/^northwind-[0-9a-f]{4}$/);
    const long = withSuffix('a'.repeat(42) + '-b');
    expect(long).toMatch(/^a{42}-[0-9a-f]{4}$/);
    expect(SLUG_REGEX.test(long)).toBe(true);
    expect(SLUG_REGEX.test(withSuffix('a'.repeat(48)))).toBe(true);
  });
});
