import { describe, expect, it } from 'vitest';
import { checkScope, defaultScope, firstOverlap, heldBy, isInside, normalizeScopePath, scopeAccess, scopeClash, scopeWords } from '../scope.js';

const FOLDER = '/Marketing/projects/Spring launch';

describe('scope paths', () => {
  it('reads workspace paths in their plain form, and refuses what isn’t one', () => {
    expect(normalizeScopePath('/Marketing//Spring launch/copy/')).toBe('/Marketing/Spring launch/copy');
    expect(normalizeScopePath('Marketing/copy')).toBeNull();
    expect(normalizeScopePath('/Marketing/../Sales')).toBeNull();
    expect(normalizeScopePath('/')).toBeNull();
  });

  it('nests at whole names, regardless of case', () => {
    expect(isInside('/Marketing/Copy/a.md', '/marketing/copy')).toBe(true);
    expect(isInside('/Marketing/copy', '/Marketing/copy')).toBe(true);
    expect(isInside('/Marketing/copywriting', '/Marketing/copy')).toBe(false);
  });

  // As the storage service compares names, and a repo scope a push's files (common/lib/name-key.ts):
  // a decomposed "Café" from a Mac is the same folder as a composed one.
  it('nests regardless of composed or decomposed accents, and of the other case folds names get', () => {
    expect(isInside('/Marketing/Cafe\u0301/menu.md', '/Marketing/Caf\u00e9')).toBe(true);
    expect(isInside('/Marketing/CAF\u00c9', '/marketing/cafe\u0301')).toBe(true);
    expect(isInside('/Sales/STRASSE/plan.md', '/Sales/Stra\u00dfe')).toBe(true);
    expect(isInside('/Marketing/Cafe/menu.md', '/Marketing/Caf\u00e9')).toBe(false);
    expect(scopeAccess('/Marketing/Cafe\u0301/menu.md', { write: ['/Marketing/Caf\u00e9'], shared: [] })).toBe('write');
  });
});

describe("a helper's scope", () => {
  it('defaults to its whole task folder, with nothing shared', () => {
    expect(checkScope(undefined, FOLDER)).toEqual({ scope: defaultScope(FOLDER) });
    expect(checkScope({ shared: [`${FOLDER}/plan.md`] }, FOLDER)).toEqual({ scope: { write: [FOLDER], shared: [`${FOLDER}/plan.md`] } });
  });

  it('keeps paths inside its folder only, each once', () => {
    expect(checkScope({ write: [`${FOLDER}/copy`, `${FOLDER.toLowerCase()}/copy/`] }, FOLDER)).toEqual({ scope: { write: [`${FOLDER}/copy`], shared: [] } });
    expect(checkScope({ write: ['/Sales/plan.md'] }, FOLDER)).toEqual({
      problem: {
        code: 'scope_outside',
        path: '/Sales/plan.md',
        message: `/Sales/plan.md is outside ${FOLDER}, the folder this helper's task works in. A helper may change only paths inside its task's folder.`,
      },
    });
    expect(checkScope({ write: Array.from({ length: 21 }, (_, i) => `${FOLDER}/${i}`) }, FOLDER)).toMatchObject({ problem: { code: 'invalid' } });
    expect(checkScope({ write: ['copy'] }, FOLDER)).toMatchObject({ problem: { code: 'invalid', path: 'copy' } });
  });
});

describe('scope overlap', () => {
  const a = { write: [`${FOLDER}/copy`], shared: [`${FOLDER}/plan.md`] };

  it("clashes where a write path meets the other's write or shared path, at any depth", () => {
    expect(scopeClash(a, { write: [`${FOLDER}/copy/emails`], shared: [] })).toBe(`${FOLDER}/copy/emails`);
    expect(scopeClash(a, { write: [FOLDER], shared: [] })).toBe(`${FOLDER}/copy`);
    expect(scopeClash({ write: [`${FOLDER}/plan.md`], shared: [] }, a)).toBe(`${FOLDER}/plan.md`);
    // Two default scopes in the same folder overlap: a lead starting several gives each a scope.
    expect(scopeClash(defaultScope(FOLDER), defaultScope(FOLDER))).toBe(FOLDER);
  });

  it('never clashes on shared files alone, nor on paths apart', () => {
    expect(scopeClash({ write: [`${FOLDER}/banner`], shared: [`${FOLDER}/plan.md`] }, a)).toBeNull();
  });

  it('lets scopes overlap inside a repo folder, each helper on its own branch', () => {
    const repo = '/Engineering/web';
    expect(scopeClash({ write: [repo], shared: [] }, { write: [`${repo}/src/pricing`], shared: [] }, [repo])).toBeNull();
    // Meeting outside the repo still clashes.
    expect(scopeClash({ write: ['/Engineering'], shared: [] }, { write: ['/Engineering/docs'], shared: [] }, [repo])).toBe('/Engineering/docs');
  });

  it("names the helper whose scope a new one overlaps, until it ends", () => {
    const going = [
      { helper: 'MKT-13', scope: { write: [`${FOLDER}/banner`], shared: [] } },
      { helper: 'MKT-14', scope: { write: [`${FOLDER}/copy`], shared: [] } },
    ];
    expect(firstOverlap({ write: [`${FOLDER}/copy`], shared: [] }, going)).toEqual({
      code: 'scope_overlap',
      path: `${FOLDER}/copy`,
      helper: 'MKT-14',
      message: `${FOLDER}/copy is MKT-14's until it ends. Give this helper another scope.`,
    });
    expect(firstOverlap({ write: [`${FOLDER}/social`], shared: [] }, going)).toBeNull();
  });
});

describe('writes in a scope', () => {
  const scope = { write: [`${FOLDER}/copy`], shared: [`${FOLDER}/plan.md`] };

  it("tells a helper's own writes from shared ones, and refuses the rest", () => {
    expect(scopeAccess(`${FOLDER}/copy/email-1.md`, scope)).toBe('write');
    expect(scopeAccess(`${FOLDER}/plan.md`, scope)).toBe('shared');
    expect(scopeAccess(`${FOLDER}/banner.png`, scope)).toBeNull();
    expect(scopeAccess('not a path', scope)).toBeNull();
  });

  it("holds a working helper's write paths from its lead, except inside a repo folder", () => {
    const working = [{ helper: 'MKT-14', scope }];
    expect(heldBy(`${FOLDER}/copy/email-1.md`, working)).toEqual({ helper: 'MKT-14', path: `${FOLDER}/copy` });
    expect(heldBy(`${FOLDER}/plan.md`, working)).toBeNull();
    expect(heldBy('/Engineering/web/src/a.ts', [{ helper: 'DEV-13', scope: { write: ['/Engineering/web'], shared: [] } }], ['/Engineering/web'])).toBeNull();
  });

  it('words a scope for an instruction', () => {
    expect(scopeWords(['/a'])).toBe('/a');
    expect(scopeWords(['/a', '/b', '/c'])).toBe('/a, /b and /c');
  });
});
