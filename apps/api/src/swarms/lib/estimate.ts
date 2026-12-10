// The estimate every `start_helpers` answer and card carries (contracts/agent-swarms.md, "Where
// helpers run"), from the slices and the places, and its words. These words reach people on the
// start card, so they say "subagents" ("Screen words"). Framework-free.
import type { RunBudget } from '../../runs/lib/run-types.js';
import { dollars } from '../../spend/lib/budget-math.js';
import type { HelperPlace, HelpersEstimate, HelperSlice } from './swarm-types.js';

/** A helper the estimate counts: its slice and where it would run. */
export interface EstimatedHelper {
  slice: HelperSlice;
  place: HelperPlace;
}

/** Whether a place runs on Otterflo's sandbox time. */
const onSandboxTime = (place: HelperPlace) => place.billing.compute === 'otterflo' && place.billing.model === 'keys';

/** The estimate: up to what the slices add up to, by place, and the sandbox minutes they may use. */
export function buildEstimate(helpers: readonly EstimatedHelper[], includedMinutesLeft: number | null): HelpersEstimate {
  const places: HelpersEstimate['places'] = [];
  for (const helper of helpers) {
    const known = places.find((place) => place.where === helper.place.where);
    if (known) known.helpers += 1;
    else places.push({ where: helper.place.where, name: helper.place.name, billing: { ...helper.place.billing }, helpers: 1 });
  }
  return {
    helpers: helpers.length,
    maxCostCents: helpers.reduce((sum, helper) => sum + helper.slice.maxCostCents, 0),
    maxMinutes: helpers.reduce((sum, helper) => sum + helper.slice.maxMinutes, 0),
    sandboxMinutes: helpers.filter((helper) => onSandboxTime(helper.place)).reduce((sum, helper) => sum + helper.slice.maxMinutes, 0),
    places,
    plan: null,
    includedMinutesLeft,
  };
}

const agents = (count: number) => `${count} subagent${count === 1 ? '' : 's'}`;

/** Where they run, in words: "in Otterflo cloud on Acme's keys", "on Build server (2) and in Otterflo cloud (1) on Acme's keys". */
function placesWords(estimate: HelpersEstimate, workspaceName: string): string {
  const name = (place: HelpersEstimate['places'][number]) => (place.where === 'cloud' ? `in ${place.name}` : `on ${place.name}`);
  const where =
    estimate.places.length === 1
      ? name(estimate.places[0]!)
      : estimate.places.map((place) => `${name(place)} (${place.helpers})`).join(' and ');
  const keys = estimate.places.some((place) => place.billing.model === 'keys');
  return keys ? `${where} on ${workspaceName}'s keys` : where;
}

/**
 * The estimate in a line: "Up to 4 subagents · up to $4.00 and 60 minutes · in Otterflo cloud on
 * Acme's keys · up to 60 of the 540 included minutes left this month".
 */
export function estimateWords(estimate: HelpersEstimate, workspaceName: string): string {
  const parts = [`Up to ${agents(estimate.helpers)}`, `up to ${dollars(estimate.maxCostCents)} and ${estimate.maxMinutes} minutes`];
  if (estimate.places.length) parts.push(placesWords(estimate, workspaceName));
  if (estimate.plan) parts.push(`${estimate.plan.name} · ${estimate.plan.sessionsAtOnce} sessions at once with this one`);
  if (estimate.sandboxMinutes > 0 && estimate.includedMinutesLeft !== null) {
    parts.push(
      estimate.sandboxMinutes <= estimate.includedMinutesLeft
        ? `up to ${estimate.sandboxMinutes} of the ${estimate.includedMinutesLeft} included minutes left this month`
        : `up to ${estimate.sandboxMinutes} minutes of Otterflo cloud time, with ${estimate.includedMinutesLeft} included minutes left this month`,
    );
  }
  return parts.join(' · ');
}

/**
 * The start card's question: "Start 3 subagents? Up to $3.00 and 45 minutes of Otterflo cloud time,
 * from this run's $5.00 and 60 minutes."
 */
export function startQuestion(estimate: HelpersEstimate, pool: RunBudget, who: 'run' | 'pool' = 'run'): string {
  const time = estimate.sandboxMinutes > 0 ? ` of Otterflo cloud time` : '';
  const from = who === 'pool' ? "your pool's" : "this run's";
  return `Start ${agents(estimate.helpers)}? Up to ${dollars(estimate.maxCostCents)} and ${estimate.maxMinutes} minutes${time}, from ${from} ${dollars(pool.maxCostCents)} and ${pool.maxMinutes} minutes.`;
}
