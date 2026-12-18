// Git jobs (contracts/git-changes.md, "Git jobs"): the API asks a server runner to do something
// in its mirror that pushes, over Redis, sealed as mirror reads are. Framework-free.

/** API → runners (consumer group `runner`): `id` and `sealed`. */
export const GIT_JOBS_STREAM = 'otterflo:git-jobs';
/** runner → API: the list a job's one reply lands on (expires after 10 minutes). */
export const gitJobReplyKey = (id: string) => `otterflo:git-job-replies:${id}`;
export const gitJobAad = (id: string) => `git-job:${id}`;
export const gitJobReplyAad = (id: string) => `git-job-reply:${id}`;
/** How long the API waits for a job's reply. */
export const GIT_JOB_WAIT_MS = 60_000;

/** Reverses one turn on the branch on GitHub, as a new commit ("Revert (pushed)"). */
export interface RevertTurnJob {
  op: 'revert_turn';
  runId: string;
  workspaceId: string;
  repo: string;
  defaultBranch: string;
  branch: string;
  /** Write access for the branch. Never logged. */
  upstream: { url: string; authorization: string };
  startSha: string;
  endSha: string;
  /** A turn that started unclean: its kept patch, applied reversed. */
  patch?: string;
  author: { name: string; email: string };
  message: string;
}

export type GitJob = RevertTurnJob;

export type RevertResult = { state: 'done'; sha: string; partial: boolean } | { state: 'conflict'; files: string[] } | { state: 'not_pushed' };

export type GitJobReply<T> = { ok: true; result: T } | { ok: false; error: { code: string; message: string } };
