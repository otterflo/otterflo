import { describe, expect, it } from 'vitest';
import { STEP_INPUT_CHARS, STEP_INPUT_ITEMS, stepInput } from '../titles.js';

describe('stepInput', () => {
  it('keeps every argument that is a string or a list of strings, whatever its name', () => {
    expect(
      stepInput({
        path: '/General/plan.md',
        from: '/General/a.md',
        to: '/Finance/a.md',
        team: 'Marketing',
        project: 'Spring launch',
        id: 'MKT-12',
        // Names no tool uses today: a new location argument is carried without a change here.
        under: '/Finance',
        folder: '/Sales/2026',
        root: 'Design',
        paths: ['/General/a.md', '/Finance/b.md'],
        files: ['/Sales/c.md'],
      }),
    ).toEqual({
      path: '/General/plan.md',
      from: '/General/a.md',
      to: '/Finance/a.md',
      team: 'Marketing',
      project: 'Spring launch',
      id: 'MKT-12',
      under: '/Finance',
      folder: '/Sales/2026',
      root: 'Design',
      paths: ['/General/a.md', '/Finance/b.md'],
      files: ['/Sales/c.md'],
    });
  });

  it('leaves out values that name no place: numbers, flags and objects', () => {
    expect(stepInput({ path: '/General/a.md', version: 3, depth: 2, created: true, nested: { path: '/Finance/x.md' }, none: null })).toEqual({
      path: '/General/a.md',
    });
  });

  it('cuts each value at 4,096 characters, between characters', () => {
    const long = `/General/${'é'.repeat(STEP_INPUT_CHARS * 2)}`;
    const input = stepInput({ path: long, paths: [long] });
    expect(Array.from(input.path as string)).toHaveLength(STEP_INPUT_CHARS);
    expect((input.path as string).startsWith('/General/')).toBe(true);
    expect((input.path as string).endsWith('…')).toBe(true);
    expect(Array.from((input.paths as string[])[0]!)).toHaveLength(STEP_INPUT_CHARS);
  });

  it('leaves out a list it would have to cut, or one that holds anything but strings', () => {
    const many = Array.from({ length: STEP_INPUT_ITEMS + 1 }, (_, i) => `/General/${i}.md`);
    const enough = many.slice(0, STEP_INPUT_ITEMS);
    expect(stepInput({ paths: many })).toEqual({});
    expect(stepInput({ paths: enough })).toEqual({ paths: enough });
    expect(stepInput({ paths: ['/General/a.md', 3] })).toEqual({});
  });

  it('makes text safe for the event: no NUL, no half emoji', () => {
    expect(stepInput({ path: '/General/a\u0000b.md', team: 'Mar\uD83Dketing' })).toEqual({ path: '/General/ab.md', team: 'Mar�keting' });
  });
});
