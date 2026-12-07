// The events a swarm writes (contracts/agent-swarms.md, "Events"), all by the API. A lead's helpers
// are read live from the lead's own events, so the chat card and the tree need one stream.
// Framework-free.
import type { HelperResult, HelperView, MessageMode, WaitUntil, WakeReason } from './swarm-types.js';

/** On the lead's events. */
export const HELPER_STARTED = 'helper.started';
export const HELPER_UPDATED = 'helper.updated';
export const HELPER_ENDED = 'helper.ended';
/** On the lead's events, when `turn-ended` parks it, and when the API wakes it. */
export const RUN_WAITING_HELPERS = 'run.waiting_helpers';
export const RUN_WOKEN = 'run.woken';
/** On a helper's events: a message from its lead. */
export const RUN_FOLLOW_UP = 'run.follow_up';

export const SWARM_EVENT_TYPES = [HELPER_STARTED, HELPER_UPDATED, HELPER_ENDED, RUN_WAITING_HELPERS, RUN_WOKEN, RUN_FOLLOW_UP] as const;
export type SwarmEventType = (typeof SWARM_EVENT_TYPES)[number];

/** `helper.started`, `helper.updated`. */
export interface HelperEventData {
  helper: HelperView;
}

/** `helper.ended`: the result in short, `summary` hidden as the helper's run hides it from the reader. */
export interface HelperEndedData {
  helper: HelperView;
  result: Pick<HelperResult, 'status' | 'summary' | 'changedFiles'> & { conflicts: string[] };
}

/** `run.waiting_helpers`. */
export interface RunWaitingHelpersData {
  helpers: string[];
  until: WaitUntil;
  turn: number;
}

/** `run.woken`. Counts as reading the results it carries ("Results flow back"). */
export interface RunWokenData {
  reason: WakeReason;
  helpers: HelperView[];
  turn: number;
}

/** `run.follow_up`, from "<lead agent> (lead)". */
export interface RunFollowUpData {
  from: { runId: string | null; agent: { id: string; name: string } };
  text: string;
  mode: MessageMode;
}

/** Why `run.stopped` stopped a helper a cascade stopped. */
export const CASCADE_REASONS = ['lead_stopped', 'lead_ended'] as const;
export type CascadeReason = (typeof CASCADE_REASONS)[number];
