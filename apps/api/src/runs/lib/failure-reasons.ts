// Why a run failed, in a word (contracts/product-api.md, "Scoreboard (server admins)" and "Log lines for alarms"):
// worked out from the run's error text, which the runner and the API write in plain words. The text itself never
// leaves here: it can hold the agent's words, a command's output or a file's path. Framework-free.
import { LOG_METRICS, metricLine } from '../../common/lib/log-metrics.js';

export const FAILURE_REASONS = [
  'runner_lost',
  'not_picked_up',
  'queue',
  'context',
  'runner_setup',
  'machine',
  'plan_limit',
  'cloud_models',
  'no_model',
  'model',
  'sandbox_hour',
  'sandbox',
  'install',
  'agent',
  'repo',
  'files',
  'other',
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

/**
 * The first rule that matches wins, so the narrower come first. Each matches the stable words of a message the
 * runner (apps/runner/src) or the API writes; notes added after a failure ("Not saved: …") match none of them.
 */
const RULES: ReadonlyArray<readonly [FailureReason, RegExp]> = [
  ['sandbox_hour', /reached the cloud sandbox's .*limit/],
  ['plan_limit', /Your Claude plan's .*ran out/],
  ['machine', /Your cloud machine |in your cloud machine isn't signed in|You left the workspace, so this run ended/],
  // A run that finished but couldn't keep its files fails with this note after the agent's last words.
  ['files', /The changed files could not be saved/],
  ['not_picked_up', /No runner picked up this run|didn't pick up this run within/],
  ['runner_lost', /The runner .*(stopped|restarted) while|restarted or lost this run|The runner .* is offline\.|was removed, so this run ended|was away for a day, so this run ended|Run my tasks on this Mac was turned off|was signed out of Otterflo/],
  ['queue', /could not be queued|could not record the plugin event/],
  ['context', /The run could not start:|is no longer a member of this workspace|The API at .* is not reachable|The API answered \d/],
  ['cloud_models', /Otterflo Cloud's models|included AI for this period|used its included AI|isn't linked to Otterflo Cloud/],
  [
    'no_model',
    /There is no .* key for this workspace|key saved for this workspace can't be read|This runner has no .* key|can't (use|call) .* models|doesn't serve .* models|only runs .* models|doesn't offer the model|The run has no model|gave this run no token|is on a private network|is not a valid address/,
  ],
  ['model', /The call to .* failed|is limiting requests for this key|doesn't know the model|had a problem \(\d+\)|refused the run's token|The model refused to go on/],
  ['install', /couldn't be installed in the sandbox/],
  ['repo', /git proxy is off|GitHub access for .* can't be had|couldn't fetch the repo|isn't in the repo|outside the run's folder|could not be checked out|repos' settings could not be written/],
  ['runner_setup', /sandbox image is not on this machine|isn't connected to this runner yet|where the storage service is|doesn't run cloud machines|secrets could not be read/],
  [
    'sandbox',
    /E2B answered|E2B can't be reached|not in this E2B team|The sandbox stopped answering|The sandbox .*is gone|The sandbox has stopped|The sandbox is paused|did not start in the sandbox|Can't reach Docker|Docker: /,
  ],
  [
    'files',
    /Nothing at .* in the workspace|a run can copy at most|The storage service (is not reachable|did not answer in time|answered)|workspace view stopped working|has no FUSE|did not mount|can't open the workspace/,
  ],
  ['agent', /The agent closed the connection|connection to the agent closed|The agent is not running|did not stop in time|The agent said:|needs to sign in:/],
];

/** The reason a run failed, from its error text; `other` when nothing matches or there is none. */
export function failureReason(error: string | null | undefined): FailureReason {
  if (!error) return 'other';
  for (const [reason, pattern] of RULES) if (pattern.test(error)) return reason;
  return 'other';
}

/** The `metric=run_failed` line for a run that ended `failed`: ids, kind, agent and reason, never the error itself. */
export function runFailedLine(run: { id: string; workspaceId: string; kind: string; agent: { id: string } | null; error: string | null }): string {
  return metricLine(LOG_METRICS.runFailed, {
    event: 'run.failed',
    reason: failureReason(run.error),
    runId: run.id,
    workspaceId: run.workspaceId,
    kind: run.kind,
    agent: run.agent?.id ?? null,
  });
}
