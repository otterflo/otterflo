// Placing a run (contracts/run-locations.md, "The fallback"): the walk over a person's order, the
// decision for a working run whose place went away, and what a run records. Framework-free.
import { type KeysFallback, type Place, type PlaceBilling, placementCost, type WhenAway, type WhenItCosts } from './places.js';

/** Why a run left, or waits for, its first place. */
export const FALLBACK_REASONS = ['asleep', 'offline', 'not_taken', 'signed_out', 'moved'] as const;
export type FallbackReason = (typeof FALLBACK_REASONS)[number];

/** Who allowed a change of who pays: the person's setting, the person's own tap, or nobody (nothing changed). */
export type AllowedBy = 'setting' | 'person' | null;

/** A place as a run names it. */
export interface PlaceRef {
  where: string;
  name: string;
}

/** Run `fallback`: where it was meant to go, and why it went elsewhere. */
export interface RunFallback {
  from: PlaceRef;
  reason: FallbackReason;
  billingChanged: boolean;
  allowedBy: AllowedBy;
  at: string;
  /**
   * On a moved run: the repos whose changes the old place couldn't push, which stay there
   * (contracts/github.md, "Moving keeps the code"). Left out on other fallbacks.
   */
  notPushed?: NotPushed[];
}

/** A repo whose changes stayed where a moved run was, and why. */
export interface NotPushed {
  mountId: string;
  repo: string;
  reason: string;
}

/** A button on a waiting run: a place that could take it now. */
export interface PlaceOffer extends PlaceRef {
  billing: PlaceBilling;
  costs: boolean;
}

/** Run `waiting`: the away place it waits for, since when, and what could take it now. */
export interface RunWaiting {
  for: PlaceRef;
  since: string;
  reason: FallbackReason;
  offers: PlaceOffer[];
}

/** Run `location`: where the run is placed or ran. */
export interface RunLocation {
  where: string;
  kind: Place['kind'];
  name: string;
  billing: PlaceBilling;
}

export const locationOf = (place: Place): RunLocation => ({ where: place.where, kind: place.kind, name: place.name, billing: { ...place.billing } });
export const refOf = (place: Pick<Place, 'where' | 'name'>): PlaceRef => ({ where: place.where, name: place.name });

/** What the walk decided. */
export type Placement =
  /** It goes to `place`; `fallback` when that isn't the order's first place. */
  | { action: 'place'; place: Place; fallback: Omit<RunFallback, 'at'> | null; costs: boolean }
  /** It waits for `place` (the first that could take it), with what could take it now. `ask`: send the person a card. */
  | { action: 'wait'; place: Place; reason: FallbackReason; offers: PlaceOffer[]; ask: boolean }
  /** No place in the order can take it: each one's reason. */
  | { action: 'none'; reasons: string[] };

export interface WalkInput {
  /** The order's places, filled in, in order. */
  places: readonly Place[];
  /** The agent's harness. */
  harness: string;
  whenItCosts: WhenItCosts;
  keysFallback: KeysFallback;
  /** The workspace's included sandbox time is used up and overage is on: Otterflo's time costs now. */
  overage: boolean;
  /** Not the first place: the run was there and wasn't taken (a reroute), or moves away from it. */
  from?: { place: Place; reason: FallbackReason } | null;
}

/** States in which a place takes a run now. A busy place takes it too: the run waits for a free slot there. */
const TAKES = new Set<Place['state']>(['ready', 'busy']);
/** States that count as away: skipped by the walk, and waited for when nothing else can take it. */
const AWAY = new Set<Place['state']>(['asleep', 'offline', 'signed_out']);

/** The away reason a place's state gives. */
export function awayReason(state: Place['state']): FallbackReason {
  return state === 'asleep' ? 'asleep' : state === 'signed_out' ? 'signed_out' : 'offline';
}

/** Whether a place can take this agent's run at all: on, and it runs the agent. */
export function canTake(place: Place, harness: string): boolean {
  return place.state !== 'off' && place.state !== 'unavailable' && place.agents.includes(harness);
}

/**
 * The walk ("Placing a run"):
 *
 * 1. Places that can't take the run drop out (turned off, without the agent, refused by their own
 *    start checks: those come in as `off` or `unavailable`).
 * 2. The first place that takes it gets it, unless placing it there costs ("Billing of a location").
 *    Then `allow` (with `keysFallback: within_budget` for a move onto keys) places it there; `ask`
 *    and `wait` leave it as an offer and the walk goes on, so a free place later in the order still
 *    takes it (who pays never changes without a yes).
 * 3. Nothing free took it: it waits for the first place that could take it, offering the places
 *    that could take it now. `ask` sends the person a card when there is one to offer.
 *
 * A busy place isn't away: it takes the run, which waits there for a free slot.
 */
export function walk(input: WalkInput): Placement {
  const candidates = input.places.filter((place) => canTake(place, input.harness));
  if (!candidates.length) return { action: 'none', reasons: input.places.map((place) => place.reason).filter((reason): reason is string => !!reason) };
  const first = input.from?.place ?? candidates[0]!;
  const firstReason: FallbackReason = input.from?.reason ?? awayReason(first.state);
  const offers: PlaceOffer[] = [];
  for (const place of candidates) {
    if (input.from && place.where.toLowerCase() === input.from.place.where.toLowerCase()) continue;
    if (!TAKES.has(place.state)) continue;
    if (!input.from && place === candidates[0]) return { action: 'place', place, fallback: null, costs: false };
    const cost = placementCost(first.billing, place.billing, input.overage);
    const fallback = { from: refOf(first), reason: firstReason, billingChanged: cost.billingChanged };
    if (!cost.costs) return { action: 'place', place, fallback: { ...fallback, allowedBy: null }, costs: false };
    const keysAllowed = !cost.ontoKeys || input.keysFallback === 'within_budget';
    if (input.whenItCosts === 'allow' && keysAllowed) return { action: 'place', place, fallback: { ...fallback, allowedBy: 'setting' }, costs: true };
    // A fallback onto the workspace's keys an admin blocked isn't offered either.
    if (keysAllowed) offers.push({ ...refOf(place), billing: { ...place.billing }, costs: true });
  }
  const waitFor = input.from?.place ?? candidates.find((place) => AWAY.has(place.state)) ?? candidates[0]!;
  return { action: 'wait', place: waitFor, reason: input.from?.reason ?? awayReason(waitFor.state), offers, ask: input.whenItCosts === 'ask' && offers.length > 0 };
}

/**
 * What a working run does once its place has been away for `moveAfterSeconds` ("While it works:
 * moving"): the person's `whenAway`, except that a Mac run that changed files in a repo folder asks
 * instead of moving, since those changes are in the person's own git there.
 */
export function whenAwayAction(whenAway: WhenAway, changedRepo: boolean): WhenAway {
  return whenAway === 'move' && changedRepo ? 'ask' : whenAway;
}

// --- what people see ("What people see") ------------------------------------------------------

const AWAY_WORDS: Record<FallbackReason, string> = {
  asleep: 'is asleep',
  offline: 'is offline',
  not_taken: "didn't pick it up",
  signed_out: 'is signed out',
  moved: 'went away',
};

/** "Alex's MacBook Pro is asleep, so this ran on alex-server." (with ", within your $5.00 run budget" when it costs). */
export function reroutedSentence(from: PlaceRef, to: Pick<Place, 'name' | 'kind'>, reason: FallbackReason, options: { costsIn?: string | null } = {}): string {
  const at = to.kind === 'cloud' ? `in ${to.name}` : `on ${to.name}`;
  const costs = options.costsIn ? `, ${options.costsIn}` : '';
  return `${from.name} ${AWAY_WORDS[reason]}, so this ran ${at}${costs}.`;
}

/** "Waiting for Alex's MacBook Pro, which is asleep. Otterflo cloud could run it now on Acme's keys." */
export function waitingSentence(waitFor: PlaceRef, reason: FallbackReason, offer: { name: string; words: string } | null): string {
  const base = `Waiting for ${waitFor.name}, which ${AWAY_WORDS[reason]}.`;
  return offer ? `${base} ${offer.name} could run it now on ${offer.words}.` : base;
}

/** The ask card: "Alex's MacBook Pro is asleep. Run this in Otterflo cloud on Acme's keys?" */
export function askSentence(waitFor: PlaceRef, reason: FallbackReason, offer: { name: string; kind: Place['kind']; words: string }): string {
  // "Run this in Otterflo cloud on Acme's keys?", and "Run this on Acme build box, on Acme's keys?"
  const at = offer.kind === 'cloud' ? `in ${offer.name}` : `on ${offer.name},`;
  return `${waitFor.name} ${AWAY_WORDS[reason]}. Run this ${at} on ${offer.words}?`;
}

/** The card for a working run: "Alex's MacBook Pro went to sleep while Claude Code was working. Finish on alex-server?" */
export function movingAskSentence(from: PlaceRef, reason: FallbackReason, agentName: string, to: Pick<Place, 'name' | 'kind'>): string {
  const went = reason === 'asleep' ? 'went to sleep' : 'went offline';
  const at = to.kind === 'cloud' ? `in ${to.name}` : `on ${to.name}`;
  return `${from.name} ${went} while ${agentName} was working. Finish ${at}?`;
}
