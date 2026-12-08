import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { applyPatch, isEmptyPatch, parseUiSettingsPatch, withDefaults } from '../ui-settings.js';

const refusal = (body: unknown): string => {
  try {
    parseUiSettingsPatch(body);
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('invalid');
    return (error as AppError).message;
  }
  throw new Error('expected a refusal');
};

describe('parseUiSettingsPatch', () => {
  it('takes the fields the document has, nulls included', () => {
    expect(parseUiSettingsPatch({ sidePanel: { order: ['chats', 'favorites'], collapsed: null }, layout: { chatSide: 'right', filePanelWidth: 480 } })).toEqual({
      sidePanel: { order: ['chats', 'favorites'], collapsed: null },
      layout: { chatSide: 'right', filePanelWidth: 480 },
    });
    expect(parseUiSettingsPatch({ layout: null })).toEqual({ layout: null });
    expect(parseUiSettingsPatch({})).toEqual({});
    expect(parseUiSettingsPatch(undefined)).toEqual({});
  });

  it('keeps section ids it does not know, when they fit', () => {
    expect(parseUiSettingsPatch({ sidePanel: { order: ['shared-with-team', 'x1'] } })).toEqual({ sidePanel: { order: ['shared-with-team', 'x1'] } });
  });

  it('refuses unknown fields at every level', () => {
    expect(refusal({ theme: 'dark' })).toMatch(/"theme"/);
    expect(refusal({ sidePanel: { width: 3 } })).toMatch(/sidePanel has no "width"/);
    expect(refusal({ layout: { chatSide: 'center', split: 1 } })).toMatch(/layout has no "split"/);
  });

  it('refuses values that do not fit', () => {
    expect(refusal([])).toMatch(/object/);
    expect(refusal({ sidePanel: 'chats' })).toMatch(/sidePanel must be an object/);
    expect(refusal({ sidePanel: { order: 'chats' } })).toMatch(/list of section ids/);
    expect(refusal({ sidePanel: { order: ['Chats'] } })).toMatch(/doesn't fit/);
    expect(refusal({ sidePanel: { order: ['1chats'] } })).toMatch(/doesn't fit/);
    expect(refusal({ sidePanel: { order: [''] } })).toMatch(/doesn't fit/);
    expect(refusal({ sidePanel: { order: ['a'.repeat(41)] } })).toMatch(/doesn't fit/);
    expect(refusal({ sidePanel: { collapsed: [3] } })).toMatch(/doesn't fit/);
    expect(refusal({ sidePanel: { collapsed: ['chats', 'chats'] } })).toMatch(/names "chats" twice/);
    expect(refusal({ sidePanel: { order: Array.from({ length: 65 }, (_, i) => `s${i}`) } })).toMatch(/at most 64/);
    expect(refusal({ layout: { chatSide: 'left' } })).toMatch(/"center" or "right"/);
    expect(refusal({ layout: { filePanelWidth: 239 } })).toMatch(/240 to 1600/);
    expect(refusal({ layout: { filePanelWidth: 1601 } })).toMatch(/240 to 1600/);
    expect(refusal({ layout: { filePanelWidth: 480.5 } })).toMatch(/whole number/);
    expect(refusal({ layout: { filePanelWidth: '480' } })).toMatch(/whole number/);
  });

  it('accepts 64 ids and the width bounds', () => {
    expect(() => parseUiSettingsPatch({ sidePanel: { order: Array.from({ length: 64 }, (_, i) => `s${i}`) } })).not.toThrow();
    expect(() => parseUiSettingsPatch({ layout: { filePanelWidth: 240 } })).not.toThrow();
    expect(() => parseUiSettingsPatch({ layout: { filePanelWidth: 1600 } })).not.toThrow();
  });
});

describe('isEmptyPatch', () => {
  it('is true only when nothing changes', () => {
    expect(isEmptyPatch({})).toBe(true);
    expect(isEmptyPatch({ sidePanel: {}, layout: {} })).toBe(true);
    expect(isEmptyPatch({ layout: null })).toBe(false);
    expect(isEmptyPatch({ sidePanel: { order: null } })).toBe(false);
  });
});

describe('applyPatch', () => {
  const stored = { sidePanel: { order: ['chats', 'favorites'], collapsed: ['shared'] }, layout: { chatSide: 'right' as const, filePanelWidth: 500 } };

  it('replaces only the fields named', () => {
    expect(applyPatch(stored, { sidePanel: { collapsed: ['chats'] } })).toEqual({
      sidePanel: { order: ['chats', 'favorites'], collapsed: ['chats'] },
      layout: { chatSide: 'right', filePanelWidth: 500 },
    });
  });

  it('puts a field, or a whole group, back to its default with null', () => {
    expect(applyPatch(stored, { layout: { filePanelWidth: null } }).layout).toEqual({ chatSide: 'right' });
    expect(applyPatch(stored, { sidePanel: null })).toEqual({ sidePanel: {}, layout: stored.layout });
  });

  it('lays a patch over nothing for the first row', () => {
    expect(applyPatch({}, { layout: { chatSide: 'right', filePanelWidth: null } })).toEqual({ sidePanel: {}, layout: { chatSide: 'right' } });
  });
});

describe('withDefaults', () => {
  it('fills in every default', () => {
    expect(withDefaults(undefined)).toEqual({ sidePanel: { order: [], collapsed: [] }, layout: { chatSide: 'center', filePanelWidth: null } });
    expect(withDefaults({ layout: { chatSide: 'right' } })).toEqual({ sidePanel: { order: [], collapsed: [] }, layout: { chatSide: 'right', filePanelWidth: null } });
  });

  it('reads what does not fit as unset', () => {
    expect(withDefaults({ sidePanel: { order: 'chats', collapsed: ['chats', 4] }, layout: { chatSide: 'up', filePanelWidth: '3' } })).toEqual({
      sidePanel: { order: [], collapsed: ['chats'] },
      layout: { chatSide: 'center', filePanelWidth: null },
    });
  });
});
