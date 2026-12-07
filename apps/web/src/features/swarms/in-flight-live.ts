import type { RunState } from "@/features/chats/run-state";
import type { ActiveRunEntry } from "@/features/runs/api";
import { runningRow } from "@/features/runs/running";
import { mergeHelperRows } from "./events";
import type { InFlightLead } from "./types";

/*
 * In flight, live ("In flight": "live through the same events"): each lead's agents as its own
 * events have them since the page was read (as the agents card merges them), each run of Working
 * as the Running list has it, and when to read the page again for what events don't carry (cards,
 * pull requests, rows hidden from the reader). Plain data, so the rules are tested without a browser.
 */

export type LiveOf = (runId: string) => RunState | null | undefined;

/** Each lead with what its events said since the page was read (`listedAt`, ms): its agents' rows and its own status. */
export function liveLeads(leads: readonly InFlightLead[], listedAt: number, liveOf: LiveOf): InFlightLead[] {
  return leads.map((lead) => {
    const live = lead.run.id ? liveOf(lead.run.id) : null;
    if (!live || (live.lastSeq === 0 && !live.run)) return lead;
    const helpers = mergeHelperRows(lead.helpers, listedAt, live.swarm);
    const status = live.status ?? lead.run.status;
    if (helpers === lead.helpers && status === lead.run.status) return lead;
    return { ...lead, run: { ...lead.run, status }, helpers };
  });
}

/**
 * Working's runs as their events have them: a run that ended here leaves at once, one that waits
 * for the person says so, and a lead waiting for its agents leaves Working for Agents at work.
 */
export function liveRuns(runs: readonly ActiveRunEntry[], liveOf: LiveOf, viewerId: string): ActiveRunEntry[] {
  return runs.flatMap((entry) => {
    const row = runningRow(entry, liveOf(entry.id), viewerId);
    if (!row || row.status === "waiting_helpers") return [];
    return [{ ...entry, status: row.status, waiting: row.waiting, currentStep: row.step ?? entry.currentStep }];
  });
}

/**
 * How far the leads' own events have come: when it moves, something about an agent changed
 * (started, ended, needs its person), and the page reads the route again for its card or review.
 */
export function leadsProgress(leads: readonly InFlightLead[], liveOf: LiveOf): number {
  let seq = 0;
  for (const lead of leads) seq += lead.run.id ? (liveOf(lead.run.id)?.swarm?.lastSeq ?? 0) : 0;
  return seq;
}
