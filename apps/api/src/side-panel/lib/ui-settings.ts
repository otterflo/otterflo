import { invalid } from '../../common/lib/errors.js';

/*
 * A person's UI settings in a workspace (contracts/side-panel.md, "UI settings"): a small typed
 * document. The row keeps only what differs from the defaults; a PATCH names what changes, and
 * `null` puts a field (or a whole group) back to its default. Framework-free.
 */

export type ChatSide = 'center' | 'right';

export interface UiSettings {
  sidePanel: { order: string[]; collapsed: string[] };
  layout: { chatSide: ChatSide; filePanelWidth: number | null };
}

/** What a PATCH may say: each field a value, or `null` for its default; each group, or `null` to reset it. */
export interface UiSettingsPatch {
  sidePanel?: { order?: string[] | null; collapsed?: string[] | null } | null;
  layout?: { chatSide?: ChatSide | null; filePanelWidth?: number | null } | null;
}

/** What the row keeps: the fields that were set, by group. */
export interface StoredUiSettings {
  sidePanel?: { order?: string[]; collapsed?: string[] };
  layout?: { chatSide?: ChatSide; filePanelWidth?: number };
}

export const SECTION_ID = /^[a-z][a-z0-9-]*$/;
export const SECTION_ID_MAX = 40;
export const SECTION_IDS_MAX = 64;
export const FILE_PANEL_WIDTH = { min: 240, max: 1600 } as const;
const CHAT_SIDES: readonly ChatSide[] = ['center', 'right'];

const GROUPS = {
  sidePanel: ['order', 'collapsed'],
  layout: ['chatSide', 'filePanelWidth'],
} as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function sectionIds(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw invalid(`${field} must be a list of section ids.`);
  if (value.length > SECTION_IDS_MAX) throw invalid(`${field} can name at most ${SECTION_IDS_MAX} sections.`);
  const seen = new Set<string>();
  for (const id of value) {
    if (typeof id !== 'string' || id.length < 1 || id.length > SECTION_ID_MAX || !SECTION_ID.test(id)) {
      throw invalid(`${field} has a section id that doesn't fit: ids are 1 to ${SECTION_ID_MAX} characters, lowercase letters, digits and dashes, starting with a letter.`);
    }
    if (seen.has(id)) throw invalid(`${field} names "${id}" twice.`);
    seen.add(id);
  }
  return [...value] as string[];
}

function unknownFields(value: Record<string, unknown>, known: readonly string[], where: string): void {
  const extra = Object.keys(value).filter((key) => !known.includes(key));
  if (extra.length) throw invalid(`${where} has no ${extra.map((key) => `"${key}"`).join(', ')}.`);
}

/** Checks a PATCH body: `400 invalid` for anything the document doesn't have or can't hold. */
export function parseUiSettingsPatch(body: unknown): UiSettingsPatch {
  if (body === undefined || body === null) return {};
  if (!isObject(body)) throw invalid('The body must be an object.');
  unknownFields(body, Object.keys(GROUPS), 'UI settings');
  const patch: UiSettingsPatch = {};

  if ('sidePanel' in body) {
    const group = body.sidePanel;
    if (group === null) patch.sidePanel = null;
    else {
      if (!isObject(group)) throw invalid('sidePanel must be an object or null.');
      unknownFields(group, GROUPS.sidePanel, 'sidePanel');
      const out: NonNullable<UiSettingsPatch['sidePanel']> = {};
      for (const field of GROUPS.sidePanel) {
        if (!(field in group)) continue;
        const value = group[field];
        out[field] = value === null ? null : sectionIds(value, `sidePanel.${field}`);
      }
      patch.sidePanel = out;
    }
  }

  if ('layout' in body) {
    const group = body.layout;
    if (group === null) patch.layout = null;
    else {
      if (!isObject(group)) throw invalid('layout must be an object or null.');
      unknownFields(group, GROUPS.layout, 'layout');
      const out: NonNullable<UiSettingsPatch['layout']> = {};
      if ('chatSide' in group) {
        const value = group.chatSide;
        if (value !== null && !CHAT_SIDES.includes(value as ChatSide)) throw invalid('layout.chatSide must be "center" or "right".');
        out.chatSide = value as ChatSide | null;
      }
      if ('filePanelWidth' in group) {
        const value = group.filePanelWidth;
        if (
          value !== null &&
          (typeof value !== 'number' || !Number.isInteger(value) || value < FILE_PANEL_WIDTH.min || value > FILE_PANEL_WIDTH.max)
        ) {
          throw invalid(`layout.filePanelWidth must be a whole number of pixels from ${FILE_PANEL_WIDTH.min} to ${FILE_PANEL_WIDTH.max}, or null.`);
        }
        out.filePanelWidth = value as number | null;
      }
      patch.layout = out;
    }
  }
  return patch;
}

/** Whether a patch changes nothing (`{}`, or groups that name no field). */
export function isEmptyPatch(patch: UiSettingsPatch): boolean {
  const groups = [patch.sidePanel, patch.layout];
  return groups.every((group) => group === undefined || (group !== null && Object.keys(group).length === 0));
}

/**
 * How the row's statement applies a patch to one group: `reset` drops what the group held;
 * `merge` is laid over what is left, its nulls then stripped (each a field put back to default).
 */
export function groupMerges(patch: UiSettingsPatch): Record<keyof typeof GROUPS, { reset: boolean; merge: Record<string, unknown> }> {
  const of = (group: Record<string, unknown> | null | undefined) =>
    group === null ? { reset: true, merge: {} } : { reset: false, merge: { ...(group ?? {}) } };
  return { sidePanel: of(patch.sidePanel), layout: of(patch.layout) };
}

/** The same change in plain code: a stored document with a patch laid over it (for the first row, and tests). */
export function applyPatch(stored: StoredUiSettings, patch: UiSettingsPatch): StoredUiSettings {
  const merges = groupMerges(patch);
  const out: StoredUiSettings = {};
  for (const name of Object.keys(GROUPS) as Array<keyof typeof GROUPS>) {
    const { reset, merge } = merges[name];
    const base: Record<string, unknown> = reset ? {} : { ...((stored[name] as Record<string, unknown> | undefined) ?? {}) };
    for (const [key, value] of Object.entries(merge)) {
      if (value === null) delete base[key];
      else base[key] = value;
    }
    (out as Record<string, unknown>)[name] = base;
  }
  return out;
}

/** The whole document: what the row holds, defaults for the rest. Anything the row holds that doesn't fit is read as unset. */
export function withDefaults(stored: unknown): UiSettings {
  const doc = isObject(stored) ? stored : {};
  const sidePanel = isObject(doc.sidePanel) ? doc.sidePanel : {};
  const layout = isObject(doc.layout) ? doc.layout : {};
  const ids = (value: unknown) => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);
  return {
    sidePanel: { order: ids(sidePanel.order), collapsed: ids(sidePanel.collapsed) },
    layout: {
      chatSide: layout.chatSide === 'right' ? 'right' : 'center',
      filePanelWidth: typeof layout.filePanelWidth === 'number' ? layout.filePanelWidth : null,
    },
  };
}
