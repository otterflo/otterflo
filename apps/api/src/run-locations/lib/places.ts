// Run locations (contracts/run-locations.md): places, a person's run order, the workspace's
// bounds and who pays at each place. Framework-free.

/** The kinds of place a run can go to. */
export const PLACE_KINDS = ['mac', 'server', 'runner', 'cloud', 'machine'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

/** A place's state now, for the picker and the walk ("A person's run order", Place). */
export const PLACE_STATES = ['ready', 'asleep', 'offline', 'busy', 'signed_out', 'off', 'unavailable'] as const;
export type PlaceState = (typeof PLACE_STATES)[number];

/** Who pays the model: the person's own plan, or API keys. */
export type BillingModel = 'plan' | 'keys';
/** Whose computer: one the person or team runs, or Otterflo's sandbox time. */
export type BillingCompute = 'own' | 'otterflo';

export interface PlaceBilling {
  model: BillingModel;
  compute: BillingCompute;
}

/** A place, as the picker and the walk see it. `where` is as a start names it. */
export interface Place {
  where: string;
  kind: PlaceKind;
  name: string;
  billing: PlaceBilling;
  state: PlaceState;
  /** The harness ids it can run now. */
  agents: string[];
  /** The API's sentence when it can't take the run; null when it can. */
  reason: string | null;
}

/** A `where` that names a place, read. */
export interface ParsedWhere {
  kind: PlaceKind;
  /** The runner's id for `mac:`, `server:` and `runner:`; null for `cloud` and `machine`. */
  id: string | null;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const NAMED = new RegExp(`^(mac|server|runner):(${UUID})$`, 'i');
/** What a run order's place and a move's `where` take. */
export const PLACE_WHERE_PATTERN = new RegExp(`^(cloud|machine|(mac|server|runner):${UUID})$`, 'i');
/** What a start's `where` takes beyond today's values: `auto`, `cloud` and `server:<id>`. */
export const AUTO_WHERE = 'auto';

/** The place a `where` names, or null for anything else (`auto`, `docker`, junk). */
export function parseWhere(where: unknown): ParsedWhere | null {
  if (typeof where !== 'string') return null;
  const value = where.trim();
  if (value.toLowerCase() === 'cloud') return { kind: 'cloud', id: null };
  if (value.toLowerCase() === 'machine') return { kind: 'machine', id: null };
  const match = NAMED.exec(value);
  return match ? { kind: match[1]!.toLowerCase() as PlaceKind, id: match[2]!.toLowerCase() } : null;
}

/** A place's `where` again: `mac:<id>`, `server:<id>`, `runner:<id>`, `cloud` or `machine`. */
export function whereOfPlace(place: ParsedWhere): string {
  return place.id ? `${place.kind}:${place.id}` : place.kind;
}

/** The same place, regardless of case. */
export function sameWhere(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

/** Who pays at each kind of place (contracts/run-locations.md, "Billing of a location"). */
export function billingOf(kind: PlaceKind, options: { sandboxTime: boolean; profile?: boolean } = { sandboxTime: false }): PlaceBilling {
  switch (kind) {
    case 'mac':
    case 'server':
      return { model: 'plan', compute: 'own' };
    case 'runner':
      // A teammate's own profile on a team server is their plan (stream 5); everything else its keys.
      return { model: options.profile ? 'plan' : 'keys', compute: 'own' };
    case 'machine':
      return { model: 'plan', compute: 'otterflo' };
    case 'cloud':
      return { model: 'keys', compute: options.sandboxTime ? 'otterflo' : 'own' };
  }
}

/** The kinds of place a person owns: never a routine's, an API key's or an agent's. */
export const PERSONAL_KINDS: readonly PlaceKind[] = ['mac', 'server', 'machine'];

// --- a person's run order --------------------------------------------------------------------

export const WHEN_IT_COSTS = ['wait', 'ask', 'allow'] as const;
export type WhenItCosts = (typeof WHEN_IT_COSTS)[number];
export const WHEN_AWAY = ['move', 'ask', 'wait'] as const;
export type WhenAway = (typeof WHEN_AWAY)[number];
export const MOVE_AFTER_SECONDS = { min: 60, max: 1_800, default: 120 } as const;
export const MAX_ORDER_PLACES = 5;

export interface OrderPlace {
  where: string;
}

/** One person's order in one workspace. */
export interface RunOrderValue {
  order: OrderPlace[];
  whenItCosts: WhenItCosts;
  whenAway: WhenAway;
  moveAfterSeconds: number;
  /**
   * "Agents my runs start may use my plan" (contracts/run-locations.md, "Agents a run starts on your
   * plan"): off by default, so helpers use the workspace's keys.
   */
  helpersOnMyPlan: boolean;
}

export const CLOUD_PLACE: OrderPlace = { where: 'cloud' };

/** The order of someone who never set one, with the workspace's `defaultOrder`. */
export function defaultRunOrder(defaultOrder: readonly OrderPlace[] = [CLOUD_PLACE]): RunOrderValue {
  return { order: defaultOrder.map((place) => ({ where: place.where })), whenItCosts: 'wait', whenAway: 'move', moveAfterSeconds: MOVE_AFTER_SECONDS.default, helpersOnMyPlan: false };
}

/** An order's places, read: each a place, no repeats, 1 to 5. A message for the first problem. */
export function checkOrderShape(order: readonly OrderPlace[]): { places: ParsedWhere[] } | { problem: string } {
  if (!order.length) return { problem: 'A run order needs at least one place.' };
  if (order.length > MAX_ORDER_PLACES) return { problem: `A run order holds at most ${MAX_ORDER_PLACES} places.` };
  const places: ParsedWhere[] = [];
  const seen = new Set<string>();
  for (const entry of order) {
    const parsed = parseWhere(entry?.where);
    if (!parsed) return { problem: `${String(entry?.where)} isn't a place: use cloud, machine, mac:<id>, server:<id> or runner:<id>.` };
    const key = whereOfPlace(parsed);
    if (seen.has(key)) return { problem: `${key} is in the order twice.` };
    seen.add(key);
    places.push(parsed);
  }
  return { places };
}

/**
 * Where a new place goes in an order ("Adding a place adds it to the order"): the person's own
 * places first (Macs, then servers), then their cloud machine, then Otterflo cloud. Nothing is
 * ever added after `cloud` by itself, so a new place never makes runs cost. Unchanged when the
 * place is there already, or the order is full.
 */
export function withPlaceAdded(order: readonly OrderPlace[], where: string): OrderPlace[] {
  const parsed = parseWhere(where);
  const current = order.map((place) => ({ where: place.where }));
  if (!parsed || current.some((place) => sameWhere(place.where, where)) || current.length >= MAX_ORDER_PLACES) return current;
  const rank = (kind: PlaceKind | undefined) => (kind === 'mac' ? 0 : kind === 'server' ? 1 : kind === 'machine' ? 2 : 3);
  const mine = rank(parsed.kind);
  // Before the first place that ranks after it (cloud and team servers rank last).
  const at = current.findIndex((place) => rank(parseWhere(place.where)?.kind) > mine);
  const index = at === -1 ? current.length : at;
  return [...current.slice(0, index), { where: whereOfPlace(parsed) }, ...current.slice(index)];
}

// --- the workspace's bounds ------------------------------------------------------------------

export interface PlaceAllow {
  mac: boolean;
  server: boolean;
  machine: boolean;
}

export const KEYS_FALLBACK = ['within_budget', 'never'] as const;
export type KeysFallback = (typeof KEYS_FALLBACK)[number];

/** Where runs Otterflo starts go with `auto`: `cloud` or a team server, and where they go when it is away. */
export interface OtterfloStarts {
  where: string;
  then: 'cloud' | null;
}

export interface RunLocationSettings {
  allow: PlaceAllow;
  keysFallback: KeysFallback;
  otterfloStarts: OtterfloStarts;
  defaultOrder: OrderPlace[];
}

export const DEFAULT_RUN_LOCATION_SETTINGS: RunLocationSettings = {
  allow: { mac: true, server: true, machine: true },
  keysFallback: 'within_budget',
  otterfloStarts: { where: 'cloud', then: null },
  defaultOrder: [CLOUD_PLACE],
};

/** A stored row's settings, with the defaults filled in. */
export function settingsOf(row: Partial<{ allow: Partial<PlaceAllow> | null; keysFallback: string | null; otterfloStarts: Partial<OtterfloStarts> | null; defaultOrder: OrderPlace[] | null }> | null): RunLocationSettings {
  const base = DEFAULT_RUN_LOCATION_SETTINGS;
  if (!row) return { ...base, allow: { ...base.allow }, otterfloStarts: { ...base.otterfloStarts }, defaultOrder: [...base.defaultOrder] };
  const allow = { ...base.allow, ...(row.allow ?? {}) };
  const keysFallback = (KEYS_FALLBACK as readonly string[]).includes(row.keysFallback ?? '') ? (row.keysFallback as KeysFallback) : base.keysFallback;
  const starts = row.otterfloStarts ?? {};
  const startsWhere = typeof starts.where === 'string' && (starts.where === 'cloud' || parseWhere(starts.where)?.kind === 'runner') ? starts.where : 'cloud';
  const otterfloStarts: OtterfloStarts = { where: startsWhere, then: startsWhere === 'cloud' ? null : starts.then === 'cloud' ? 'cloud' : null };
  const defaultOrder = Array.isArray(row.defaultOrder) && row.defaultOrder.length ? row.defaultOrder.map((place) => ({ where: place.where })) : [...base.defaultOrder];
  return { allow, keysFallback, otterfloStarts, defaultOrder };
}

/** Whether the workspace lets people use this kind of place: Macs, servers and cloud machines can be turned off. */
export function kindAllowed(allow: PlaceAllow, kind: PlaceKind): boolean {
  if (kind === 'mac' || kind === 'server' || kind === 'machine') return allow[kind];
  return true;
}

/** "Acme doesn't allow runs on personal servers." */
export function kindOffMessage(workspaceName: string, kind: PlaceKind): string {
  const words = kind === 'mac' ? "people's own Macs" : kind === 'server' ? 'personal servers' : 'cloud machines';
  return `${workspaceName} doesn't allow runs on ${words}.`;
}

// --- who pays --------------------------------------------------------------------------------

/**
 * Whether a placement costs ("Billing of a location"), compared with the first place in the
 * person's order: it moves the run onto API keys from the person's plan, or onto Otterflo's
 * sandbox time while the workspace's included time is used up (`overage`). Included time costs no
 * money. `billingChanged` says whether who pays changed at all.
 */
export function placementCost(first: PlaceBilling, to: PlaceBilling, overage: boolean): { costs: boolean; ontoKeys: boolean; billingChanged: boolean } {
  const ontoKeys = first.model === 'plan' && to.model === 'keys';
  const ontoOverage = to.compute === 'otterflo' && overage;
  return { costs: ontoKeys || ontoOverage, ontoKeys, billingChanged: first.model !== to.model || first.compute !== to.compute };
}

/** What clients say instead of a cost, for a place's billing: "Your Claude plan", "Acme's keys", "Otterflo cloud time". */
export function billingWords(billing: PlaceBilling, options: { workspaceName: string; planName?: string | null }): string {
  if (billing.model === 'plan') return options.planName ?? 'Your own plan';
  if (billing.compute === 'otterflo') return 'Otterflo cloud time';
  return `${options.workspaceName}'s keys`;
}
