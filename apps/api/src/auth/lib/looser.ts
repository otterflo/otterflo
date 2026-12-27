// What gives agents more, and who may do it (contracts/product-api.md, "What an API key can't do").
// An agent on a person's computer often holds that person's API key, so the key must not be a way
// around the person: with it, what agents may do gets stricter or stays, never looser. Every setting
// that holds agents back compares what it was with what it would be by these functions, so no route
// has an idea of its own of what looser is.
import { forbidden } from '../../common/lib/errors.js';
import type { PluginRule } from '../../plugins/lib/abilities.js';
import { RUN_MODES } from '../../runs/lib/run-types.js';
import type { Level } from '../../sources/lib/source-types.js';
import type { Actor } from './actor.js';

export const KEY_CANT_LOOSEN = "An API key can't give agents more. Sign in and change it in Otterflo.";

type Caller = Pick<Actor, 'apiKey' | 'run' | 'connection'>;

/** Whether the person calls themselves, signed in: not their API key, a run or a connected agent. */
export const isSignedIn = (actor: Caller): boolean => !actor.apiKey && !actor.run && !actor.connection;

/** Refuses a change that gives agents more, unless the person makes it signed in. */
export function requireSignedIn(actor: Caller): void {
  if (!isSignedIn(actor)) throw forbidden(KEY_CANT_LOOSEN);
}

/** For an order from the strictest to the loosest: whether `after` is looser than `before`. */
const laterIn =
  <T extends string>(order: readonly T[]) =>
  (before: T, after: T): boolean =>
    order.indexOf(after) > order.indexOf(before);

/** A rule for a tool, an ability or an API. Needs approval runs in Auto, so it is looser than Ask. */
export const looserRule = laterIn<PluginRule>(['off', 'ask', 'needs_approval', 'allowed']);

/** A run's mode: RUN_MODES goes from the least to the most an agent does without asking. */
export const looserMode = laterIn(RUN_MODES);

/** What someone sees of a database's column. */
export const looserLevel = laterIn<Level>(['hidden', 'masked', 'visible']);

/** A switch that opens something. */
export const switchedOn = (before: boolean, after: boolean): boolean => after && !before;

/** A limit on what agents do. */
export const higher = (before: number, after: number): boolean => after > before;

/** A set, such as who may use something: whether it has anything that nothing in it covered before. */
export const wider = <T>(before: readonly T[], after: readonly T[], covers: (had: T, now: T) => boolean = (had, now) => had === now): boolean =>
  after.some((now) => !before.some((had) => covers(had, now)));
