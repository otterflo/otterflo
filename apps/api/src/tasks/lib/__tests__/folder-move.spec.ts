import { describe, expect, it } from 'vitest';
import { movedGlob, movedPath, movedSubpath, pathBelow } from '../folder-move.js';

const P = '/Marketing/Spring launch';
const Q = '/Marketing/projects/Spring launch';

describe('movedPath', () => {
  it('moves the folder itself and what is inside it, in any case, keeping the rest as spelled', () => {
    expect(movedPath('/Marketing/Spring launch', P, Q)).toBe(Q);
    expect(movedPath('/marketing/SPRING LAUNCH/Posts/social.design', P, Q)).toBe('/Marketing/projects/Spring launch/Posts/social.design');
    expect(movedPath('/Marketing/Spring launch/', P, Q)).toBe(Q);
  });

  it('matches whole names only', () => {
    expect(movedPath('/Marketing/Spring', P, Q)).toBeNull();
    expect(movedPath('/Marketing/Spring launch 2/x.design', P, Q)).toBeNull();
    expect(movedPath('/Marketing', P, Q)).toBeNull();
    expect(movedPath('/Sales/Spring launch', P, Q)).toBeNull();
  });

  it('compares names as storage does (common/lib/name-key.ts): composed or decomposed, any case', () => {
    const decomposed = '/Marketing/Café launch/menu.design';
    expect(movedPath(decomposed, '/Marketing/Café launch', '/Marketing/projects/Café launch')).toBe('/Marketing/projects/Café launch/menu.design');
    expect(movedPath('/Sales/STRASSE/plan.md', '/Sales/Stra\u00dfe', '/Sales/Road')).toBe('/Sales/Road/plan.md');
  });
});

describe('movedSubpath', () => {
  it('moves a path below the team folder', () => {
    expect(movedSubpath('Spring launch', 'Spring launch', 'projects/Spring launch')).toBe('projects/Spring launch');
    expect(movedSubpath('spring launch/assets', 'Spring launch', 'projects/Spring launch')).toBe('projects/Spring launch/assets');
    expect(movedSubpath('Spring', 'Spring launch', 'projects/Spring launch')).toBeNull();
    // The team folder itself never moves.
    expect(movedSubpath('', 'Spring launch', 'projects/Spring launch')).toBeNull();
    expect(movedSubpath('Spring launch', '', 'projects')).toBeNull();
  });
});

describe('pathBelow', () => {
  it('is the path below a folder strictly inside it', () => {
    expect(pathBelow(P, '/Marketing')).toBe('Spring launch');
    expect(pathBelow(Q, '/marketing')).toBe('projects/Spring launch');
    expect(pathBelow(P, P)).toBeNull();
    expect(pathBelow(P, '/Sales')).toBeNull();
  });
});

describe('movedGlob', () => {
  it('moves a glob whose first names spell out the folder', () => {
    expect(movedGlob('spring launch/**/*.md', 'Spring launch', 'projects/Spring launch')).toBe('projects/Spring launch/**/*.md');
    expect(movedGlob('Spring launch/notes.md', 'Spring launch', 'projects/Spring launch')).toBe('projects/Spring launch/notes.md');
    expect(movedGlob('Spring launch', 'Spring launch', 'projects/Spring launch')).toBe('projects/Spring launch');
  });

  it('leaves a glob that names the folder by a pattern, or another folder', () => {
    expect(movedGlob('**/*.csv', 'Spring launch', 'projects/Spring launch')).toBeNull();
    expect(movedGlob('Spring*/**', 'Spring launch', 'projects/Spring launch')).toBeNull();
    expect(movedGlob('{Spring launch,Fall}/**', 'Spring launch', 'projects/Spring launch')).toBeNull();
    expect(movedGlob('Spring launches/**', 'Spring launch', 'projects/Spring launch')).toBeNull();
  });

  it('reads a comma outside braces as part of a name', () => {
    expect(movedGlob('Q1, Q2/*.md', 'Q1, Q2', 'projects/Q1, Q2')).toBe('projects/Q1, Q2/*.md');
  });
});
