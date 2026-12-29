import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { applyPatch, hiddenApps, isEmptyPatch, menuChange, parseUiSettingsPatch, withDefaults } from '../ui-settings.js';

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
    expect(parseUiSettingsPatch({ layout: { chatWidth: 460 } })).toEqual({ layout: { chatWidth: 460 } });
    expect(parseUiSettingsPatch({ layout: { chatWidth: null } })).toEqual({ layout: { chatWidth: null } });
    expect(parseUiSettingsPatch({ layout: null })).toEqual({ layout: null });
    expect(parseUiSettingsPatch({})).toEqual({});
    expect(parseUiSettingsPatch(undefined)).toEqual({});
  });

  it('takes the sections taken out of the menu, whole, and null for all shown', () => {
    expect(parseUiSettingsPatch({ menu: { hidden: ['code', 'tasks', 'design'] } })).toEqual({ menu: { hidden: ['code', 'tasks', 'design'] } });
    expect(parseUiSettingsPatch({ menu: { hidden: [] } })).toEqual({ menu: { hidden: [] } });
    expect(parseUiSettingsPatch({ menu: { hidden: null } })).toEqual({ menu: { hidden: null } });
    expect(parseUiSettingsPatch({ menu: null })).toEqual({ menu: null });
    expect(parseUiSettingsPatch({ menu: {} })).toEqual({ menu: {} });
  });

  it('refuses a menu it cannot hold: another section, one named twice, too many, not a list', () => {
    expect(refusal({ menu: 'code' })).toBe('menu must be an object or null.');
    expect(refusal({ menu: ['code'] })).toBe('menu must be an object or null.');
    expect(refusal({ menu: { hidden: ['code'], shown: ['tasks'] } })).toBe('menu has no "shown".');
    expect(refusal({ menu: { hidden: 'code' } })).toBe('menu.hidden must be a list of sections: tasks, design or code.');
    expect(refusal({ menu: { hidden: { 0: 'code' } } })).toBe('menu.hidden must be a list of sections: tasks, design or code.');
    // Every other section always shows.
    for (const other of ['home', 'inbox', 'chats', 'routines', 'history', 'plugins', 'apps', 'designs', 'Code', '', ' code', 3, null, ['code']]) {
      expect(refusal({ menu: { hidden: [other] } }), String(other)).toBe('Only tasks, design and code can be taken out of the menu.');
    }
    expect(refusal({ menu: { hidden: ['code', 'code'] } })).toBe('menu.hidden names "code" twice.');
    expect(refusal({ menu: { hidden: ['tasks', 'design', 'code', 'tasks'] } })).toBe('menu.hidden can name at most 3 sections.');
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
    for (const chatWidth of [319, 721, 400.5, '400', true, [400], Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(refusal({ layout: { chatWidth } }), String(chatWidth)).toBe('layout.chatWidth must be a whole number of pixels from 320 to 720, or null.');
    }
  });

  it('accepts 64 ids and the width bounds', () => {
    expect(() => parseUiSettingsPatch({ sidePanel: { order: Array.from({ length: 64 }, (_, i) => `s${i}`) } })).not.toThrow();
    expect(() => parseUiSettingsPatch({ layout: { filePanelWidth: 240 } })).not.toThrow();
    expect(() => parseUiSettingsPatch({ layout: { filePanelWidth: 1600 } })).not.toThrow();
    expect(() => parseUiSettingsPatch({ layout: { chatWidth: 320 } })).not.toThrow();
    expect(() => parseUiSettingsPatch({ layout: { chatWidth: 720 } })).not.toThrow();
  });
});

describe('isEmptyPatch', () => {
  it('is true only when nothing changes', () => {
    expect(isEmptyPatch({})).toBe(true);
    expect(isEmptyPatch({ sidePanel: {}, layout: {} })).toBe(true);
    expect(isEmptyPatch({ layout: null })).toBe(false);
    expect(isEmptyPatch({ sidePanel: { order: null } })).toBe(false);
    expect(isEmptyPatch({ menu: {} })).toBe(true);
    expect(isEmptyPatch({ menu: null })).toBe(false);
    expect(isEmptyPatch({ menu: { hidden: null } })).toBe(false);
    expect(isEmptyPatch({ menu: { hidden: [] } })).toBe(false);
  });
});

describe('menuChange', () => {
  it('says what the column becomes, and that nothing is said about it otherwise', () => {
    expect(menuChange({})).toEqual({ named: false, hidden: null });
    expect(menuChange({ menu: {} })).toEqual({ named: false, hidden: null });
    expect(menuChange({ sidePanel: null, layout: null })).toEqual({ named: false, hidden: null });
    expect(menuChange({ menu: { hidden: ['design'] } })).toEqual({ named: true, hidden: ['design'] });
    // All shown is one thing, however it is said.
    for (const menu of [null, { hidden: null }, { hidden: [] }]) expect(menuChange({ menu })).toEqual({ named: true, hidden: null });
  });
});

describe('hiddenApps', () => {
  it('reads null as all shown, and leaves out a section this version does not know', () => {
    expect(hiddenApps(null)).toEqual([]);
    expect(hiddenApps(undefined)).toEqual([]);
    expect(hiddenApps(['code', 'tasks'])).toEqual(['code', 'tasks']);
    expect(hiddenApps(['apps', 'code', 'home'])).toEqual(['code']);
    expect(hiddenApps('code')).toEqual([]);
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
    expect(applyPatch({ layout: { ...stored.layout, chatWidth: 460 } }, { layout: { chatWidth: null } }).layout).toEqual(stored.layout);
  });

  it('keeps the menu out of the document: it has a column of its own', () => {
    expect(applyPatch(stored, { menu: { hidden: ['code'] } })).toEqual(stored);
    expect(applyPatch({}, { menu: { hidden: ['code'] } })).toEqual({ sidePanel: {}, layout: {} });
  });

  it('lays a patch over nothing for the first row', () => {
    expect(applyPatch({}, { layout: { chatSide: 'right', filePanelWidth: null } })).toEqual({ sidePanel: {}, layout: { chatSide: 'right' } });
  });
});

describe('withDefaults', () => {
  it('fills in every default', () => {
    expect(withDefaults(undefined)).toEqual({ sidePanel: { order: [], collapsed: [] }, layout: { chatSide: 'center', filePanelWidth: null, chatWidth: null } });
    expect(withDefaults({ layout: { chatSide: 'right' } })).toEqual({ sidePanel: { order: [], collapsed: [] }, layout: { chatSide: 'right', filePanelWidth: null, chatWidth: null } });
    expect(withDefaults({ layout: { chatWidth: 460 } }).layout).toEqual({ chatSide: 'center', filePanelWidth: null, chatWidth: 460 });
  });

  it('reads what does not fit as unset', () => {
    expect(withDefaults({ sidePanel: { order: 'chats', collapsed: ['chats', 4] }, layout: { chatSide: 'up', filePanelWidth: '3' } })).toEqual({
      sidePanel: { order: [], collapsed: ['chats'] },
      layout: { chatSide: 'center', filePanelWidth: null, chatWidth: null },
    });
    for (const chatWidth of ['460', 319, 721, 400.5]) expect(withDefaults({ layout: { chatWidth } }).layout.chatWidth, String(chatWidth)).toBeNull();
  });
});
