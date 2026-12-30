import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { filesOfPart, SLOW_FILES } from '../parts.js';

const SUFFIX = '.e2e-spec.ts';
const files = readdirSync(new URL('../..', import.meta.url), { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith(SUFFIX));
const partsOf = (paths: readonly string[], count: number) => Array.from({ length: count }, (_, at) => filesOfPart(paths, at + 1, count));

describe("the e2e suite's parts", () => {
  it('have every file once, in any number of parts', () => {
    expect(files.length).toBeGreaterThan(100);
    for (const count of [1, 2, 3, 6, 8, 13]) expect(partsOf(files, count).flat().sort()).toEqual([...files].sort());
  });

  it('are the same on every machine, whatever order the files come in', () => {
    expect(partsOf([...files].reverse(), 8)).toEqual(partsOf(files, 8));
  });

  it('take about as long as each other', () => {
    const seconds = partsOf(files, 8).map((paths) => paths.reduce((sum, path) => sum + (SLOW_FILES[path.slice(0, -SUFFIX.length)] ?? 6), 0));
    // One part may have one usual file more than another, not a slow one.
    expect(Math.max(...seconds) - Math.min(...seconds)).toBeLessThanOrEqual(6);
  });

  it('name only files that are there', () => {
    for (const name of Object.keys(SLOW_FILES)) expect(files).toContain(`${name}${SUFFIX}`);
  });
});
