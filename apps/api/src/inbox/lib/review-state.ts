// Where a run's review stands for its person (the Inbox's review rows): how many of the files it
// changed they kept or rewound, and when the review was handled. Framework-free.
import type { ReviewDecision } from '../../file-reviews/entities/file-review.entity.js';
import type { RunFileChanges } from '../../runs/lib/run-types.js';

/** A person's review of a file: the newest version they reviewed, and what they did. */
export interface FileReviewState {
  version: number;
  decision: ReviewDecision;
  decidedAt: Date;
}

export interface ReviewState {
  /** Files the run changed. */
  files: number;
  /** Of those, the ones the person kept, and rewound, at the run's version or a later one. Null until the run's changes are counted. */
  kept: number | null;
  rewound: number | null;
  /** When the last of its files was kept or rewound, once every one has been; else null. */
  reviewedAt: Date | null;
  /** When the review left "Needs you": marked done, or every file reviewed, whichever came first. */
  handledAt: Date | null;
}

/**
 * The review of a run with these changes, given the person's file reviews by node id and when
 * they marked it done. A review at an older version than the run's doesn't count for it.
 */
export function reviewState(
  run: { changedFiles: readonly string[]; fileChanges: RunFileChanges | null; reviewDoneAt: Date | null },
  reviews: ReadonlyMap<string, FileReviewState>,
): ReviewState {
  const files = run.changedFiles.length;
  let kept: number | null = null;
  let rewound: number | null = null;
  let reviewedAt: Date | null = null;
  if (run.fileChanges) {
    kept = 0;
    rewound = 0;
    let last: Date | null = null;
    for (const file of run.fileChanges.files) {
      const review = reviews.get(file.nodeId);
      if (!review || review.version < file.version) continue;
      if (review.decision === 'kept') kept++;
      else rewound++;
      if (!last || review.decidedAt > last) last = review.decidedAt;
    }
    // Every file the run changed has a decision (files it couldn't find can't have one).
    if (files > 0 && kept + rewound === files) reviewedAt = last;
  }
  const handled = [run.reviewDoneAt, reviewedAt].filter((at): at is Date => at !== null);
  const handledAt = handled.length ? new Date(Math.min(...handled.map((at) => at.getTime()))) : null;
  return { files, kept, rewound, reviewedAt, handledAt };
}
