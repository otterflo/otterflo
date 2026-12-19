// The Lookups pages' data (contracts/lookups.md, "REST for the Lookups pages"), from what the
// service read: the switches, which lookups the lookup service can answer, and the month's usage.
// Pure, so the pages' rules are tested without a database. Framework-free.
import { LOOKUP_CATEGORIES, LOOKUP_PLATFORMS, type LookupCategory, type LookupEntry, type LookupPrice, LOOKUPS, lookupPlatformById, lookupsInCategory } from '@otterflo/lookups';
import type { AnsweredByViewDto, CategoryStatus, LookupCategoryCardDto, LookupListItemDto, LookupRowDto, PersonRefDto, PlatformDto, TeamRowDto } from '../dto/lookups.dto.js';
import { type LookupSwitch, lookupOn, teamCategoryOn, workspaceCategoryOn, workspaceCategoryRow, workspaceLookupOn } from './switches.js';

/** Whether the lookup service can answer a lookup now, and at what price. */
export interface LookupState {
  available: boolean;
  reason: 'not_offered' | 'paused' | null;
  price: LookupPrice | null;
}

/** A switch row with who set it. */
export interface NamedSwitch extends LookupSwitch {
  setByName: string | null;
}

export interface UsageLine {
  lookup: string;
  teamId: string | null;
  calls: number;
  spentCents: number;
}

export interface PageInputs {
  switches: readonly NamedSwitch[];
  /** By lookup id, every catalog id (the web tools included). A missing id is `not_offered`. */
  states: ReadonlyMap<string, LookupState>;
  usage: readonly UsageLine[];
}

const NOT_OFFERED: LookupState = { available: false, reason: 'not_offered', price: null };

export const stateOf = (inputs: PageInputs, id: string): LookupState => inputs.states.get(id) ?? NOT_OFFERED;

/** Money in answers: cents to 4 decimals. */
const money = (value: number): number => Math.round(value * 10_000) / 10_000;

const platformsOf = (ids: readonly string[]): PlatformDto[] =>
  ids.flatMap((id) => {
    const platform = lookupPlatformById(id);
    return platform ? [{ id: platform.id, name: platform.name, logo: platform.logo }] : [];
  });

/** A category's platforms: the union of its lookups', in catalog order. */
export function categoryPlatforms(category: string): PlatformDto[] {
  const used = new Set(lookupsInCategory(category).flatMap((entry) => entry.platforms));
  return platformsOf(LOOKUP_PLATFORMS.filter((platform) => used.has(platform.id)).map((platform) => platform.id));
}

/** A lookup's on/off at the workspace: its category's switch and its own. */
export const workspaceOnOf = (inputs: PageInputs, entry: LookupEntry): boolean => lookupOn(inputs.switches, entry, null);

function usageOf(inputs: PageInputs, match: (line: UsageLine) => boolean): { calls: number; cents: number } {
  let calls = 0;
  let cents = 0;
  for (const line of inputs.usage) {
    if (!match(line)) continue;
    calls += line.calls;
    cents += line.spentCents;
  }
  return { calls, cents: money(cents) };
}

const personOf = (id: string | null, name: string | null): PersonRefDto | null => (id ? { userId: id, name: name ?? 'Someone' } : null);

export function categoryCard(category: LookupCategory, inputs: PageInputs): LookupCategoryCardDto {
  const entries = lookupsInCategory(category.id);
  const ids = new Set(entries.map((entry) => entry.id));
  const on = workspaceCategoryOn(inputs.switches, category.id);
  const row = workspaceCategoryRow(inputs.switches, category.id) as NamedSwitch | null;
  const availableEntries = entries.filter((entry) => stateOf(inputs, entry.id).available);
  // "n of m on": an unavailable lookup isn't counted on.
  const lookupsOn = availableEntries.filter((entry) => workspaceOnOf(inputs, entry)).length;
  const froms = availableEntries.flatMap((entry) => {
    const price = stateOf(inputs, entry.id).price;
    return price ? [price.fromMicros] : [];
  });
  const status: CategoryStatus = !availableEntries.length ? 'coming_soon' : !on ? 'off' : lookupsOn > 0 ? 'active' : 'off';
  const month = usageOf(inputs, (line) => ids.has(line.lookup));
  return {
    id: category.id,
    title: category.title,
    icon: category.icon,
    platformsNote: category.platformsNote,
    platforms: categoryPlatforms(category.id),
    on,
    offBy: !on && row ? personOf(row.setBy, row.setByName) : null,
    offAt: !on && row?.setAt ? new Date(row.setAt).toISOString() : null,
    lookups: entries.length,
    lookupsOn,
    available: availableEntries.length,
    fromMicros: froms.length ? Math.min(...froms) : null,
    monthCents: month.cents,
    monthCalls: month.calls,
    status,
  };
}

export const categoryCards = (inputs: PageInputs): LookupCategoryCardDto[] => [...LOOKUP_CATEGORIES].sort((a, b) => a.order - b.order).map((category) => categoryCard(category, inputs));

/** The flat list for P9's search and Off tab: `on` is the workspace's value. */
export const lookupList = (inputs: PageInputs): LookupListItemDto[] =>
  LOOKUPS.map((entry) => ({ id: entry.id, category: entry.category, title: entry.title, summary: entry.summary, on: workspaceOnOf(inputs, entry), available: stateOf(inputs, entry.id).available }));

export function lookupRow(entry: LookupEntry, inputs: PageInputs, answeredBy: AnsweredByViewDto | null): LookupRowDto {
  const state = stateOf(inputs, entry.id);
  const month = usageOf(inputs, (line) => line.lookup === entry.id);
  // The row's own switch: the lookup's, whatever its category's (P10 grays rows of an off category, their switches still settable).
  const on = workspaceLookupOn(inputs.switches, entry.id);
  return {
    id: entry.id,
    title: entry.title,
    summary: entry.summary,
    platforms: platformsOf(entry.platforms),
    price: state.price ?? entry.price,
    on,
    available: state.available,
    reason: state.available ? null : (state.reason ?? 'not_offered'),
    answeredBy: on ? null : answeredBy,
    monthCalls: month.calls,
    monthCents: month.cents,
  };
}

export function teamRow(team: { id: string; name: string }, category: string, inputs: PageInputs): TeamRowDto {
  const ids = new Set(lookupsInCategory(category).map((entry) => entry.id));
  const month = usageOf(inputs, (line) => line.teamId === team.id && ids.has(line.lookup));
  return { teamId: team.id, name: team.name, on: teamCategoryOn(inputs.switches, team.id, category), monthCalls: month.calls, monthCents: month.cents };
}

/** "Turned off in this workspace: Search social posts, List followers. Say so if you need one." */
export function offLine(titles: readonly string[]): string | null {
  if (!titles.length) return null;
  return `Turned off in this workspace: ${titles.join(', ')}. Say so if you need one.`;
}

/** "Search social posts (social_search) is answered by the Hootsuite plugin here (account "Acme"): …" */
export function answeredLine(entry: Pick<LookupEntry, 'id' | 'title'>, account: { providerName: string; name: string }): string {
  return `${entry.title} (${entry.id}) is answered by the ${account.providerName} plugin here (account "${account.name}"): use find_plugin_apis and run_plugin_api with it instead.`;
}
