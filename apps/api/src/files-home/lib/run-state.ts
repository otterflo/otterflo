// Where an agent run on Files Home stands (contracts/product-api.md, "Files Home": `runs[].state`),
// worked out for the run's person as their Inbox does. Framework-free.
import { type FileReviewState, reviewState } from '../../inbox/lib/review-state.js';
import type { RunFileChanges, RunStatus } from '../../runs/lib/run-types.js';

export const RUN_HOME_STATES = ['working', 'waiting', 'open', 'kept', 'rewound', 'reviewed'] as const;
export type RunHomeState = (typeof RUN_HOME_STATES)[number];

/**
 * `working` while queued or running, `waiting` while it waits for its person's answer, then where
 * their review stands: `open` until they kept or rewound every file it changed, or marked it done;
 * `kept` or `rewound` when every file was; `reviewed` for some of each, or marked done. Null for a
 * run that ended without a file to review.
 */
export function runHomeState(
  run: { status: RunStatus; changedFiles: readonly string[]; fileChanges: RunFileChanges | null; reviewDoneAt: Date | null },
  reviews: ReadonlyMap<string, FileReviewState>,
): RunHomeState | null {
  if (run.status === 'queued' || run.status === 'running') return 'working';
  if (run.status === 'waiting_approval') return 'waiting';
  const state = reviewState(run, reviews);
  if (state.files === 0) return null;
  if (!state.handledAt) return 'open';
  if (state.reviewedAt && state.kept === state.files) return 'kept';
  if (state.reviewedAt && state.rewound === state.files) return 'rewound';
  return 'reviewed';
}
