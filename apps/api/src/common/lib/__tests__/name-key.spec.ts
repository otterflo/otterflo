import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { nameKey, sameName } from '../name-key.js';

// The cases crates/otterflo-names's tests read too: the storage service, the runner and this API
// key names alike.
const cases = JSON.parse(readFileSync(new URL('../../../../../../crates/otterflo-names/cases.json', import.meta.url), 'utf8')) as {
  same: Array<[string, string]>;
  different: Array<[string, string]>;
  keys: Array<{ name: string; key: string }>;
};

describe('the name key', () => {
  it('has the shared cases', () => {
    expect(cases.same.length).toBeGreaterThan(10);
    expect(cases.different.length).toBeGreaterThan(5);
    expect(cases.keys.length).toBeGreaterThan(5);
  });

  it.each(cases.same)('%j and %j are the same name', (a, b) => {
    expect(sameName(a, b)).toBe(true);
    expect(nameKey(a)).toBe(nameKey(b));
  });

  it.each(cases.different)('%j and %j are different names', (a, b) => {
    expect(sameName(a, b)).toBe(false);
  });

  it.each(cases.keys.map((one) => [one.name, one.key] as const))('keys %j as %j', (name, key) => {
    expect(nameKey(name)).toBe(key);
    expect(nameKey(key)).toBe(key);
  });

  it('keys a path name by name', () => {
    for (const [a, b] of cases.same) {
      for (const path of [a, b]) expect(nameKey(path)).toBe(path.split('/').map(nameKey).join('/'));
    }
  });
});
