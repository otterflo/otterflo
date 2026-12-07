import { describe, expect, it } from 'vitest';
import { FAILURE_REASONS, type FailureReason, failureReason } from '../failure-reasons.js';

// The runner's and the API's own words (apps/runner/src, apps/api/src), as runs keep them in `error`.
const EXAMPLES: ReadonlyArray<readonly [FailureReason, string]> = [
  ['runner_lost', "The runner stopped while OpenCode was working on this run. It can't pick up where it left off yet, so start the run again."],
  ['runner_lost', 'The runner restarted while Claude Code was working on this run.'],
  ['runner_lost', 'The runner Build box is offline.'],
  ['runner_lost', 'The runner Build box was removed, so this run ended.'],
  ['runner_lost', "The Otterflo app on Alex's MacBook Pro restarted or lost this run. Start the run again."],
  ['runner_lost', "Alex's MacBook Pro was away for a day, so this run ended. Start it again, or run it in Otterflo cloud."],
  ['not_picked_up', 'No runner picked up this run within 10 minutes.'],
  ['not_picked_up', "The runner Build box didn't pick up this run within 10 minutes."],
  ['queue', 'The run could not be queued. Try again in a moment.'],
  ['context', 'The run could not start: The API at http://api.internal is not reachable.'],
  ['context', 'Sam Taylor is no longer a member of this workspace.'],
  ['runner_setup', 'The run failed: the OpenCode sandbox image is not on this machine.'],
  ['machine', 'Your cloud machine was lost, so this run ended.'],
  ['machine', "Claude Code in your cloud machine isn't signed in. Sign in to Claude again, then start the run again."],
  ['machine', 'You left the workspace, so this run ended.'],
  ['plan_limit', "Your Claude plan's 5-hour limit ran out. It resets in 2 hours 10 minutes."],
  ['cloud_models', "This workspace's included AI for this period is used up. Add AI credit, or use a model provider of the workspace's own."],
  ['cloud_models', "Otterflo Cloud's models can't be reached right now. Start the run again in a few minutes."],
  ['no_model', 'There is no Anthropic key for this workspace. Add one in Settings › Models.'],
  ['no_model', 'The run has no model.'],
  ['model', 'The call to Claude Sonnet failed: overloaded_error'],
  ['model', 'OpenAI is limiting requests for this key. Try again later.'],
  ['model', "The model proxy refused the run's token."],
  ['sandbox_hour', "This run reached the cloud sandbox's 1-hour limit, so the sandbox ended under it. Start the run again to carry on."],
  ['sandbox', 'The run failed: E2B answered 429 to making a sandbox: rate limit exceeded'],
  ['sandbox', 'The run failed: The sandbox stopped answering while a command ran.'],
  ['sandbox', "The run failed: Can't reach Docker at unix:///var/run/docker.sock. Is Docker running?"],
  ['install', "The run failed: Claude Code couldn't be installed in the sandbox: npm ci failed (exit 1): npm ERR! network"],
  ['agent', 'The run failed: The agent closed the connection.'],
  ['agent', 'Internal error The agent said: panic: index out of range'],
  ['repo', 'The run failed: acme/app could not be checked out at /Engineering/projects/acme/app.'],
  ['files', 'The run failed: Nothing at /Finance/plan.md in the workspace.'],
  ['files', 'The run failed: The workspace view stopped working.'],
  ['files', "Here's the summary you asked for. The changed files could not be saved: the storage service is not reachable. The run's sandbox is kept for an hour."],
  ['other', 'The run failed.'],
  ['other', 'Something nobody has seen before.'],
];

describe('failureReason', () => {
  it.each(EXAMPLES)('reads %s from "%s"', (reason, error) => {
    expect(failureReason(error)).toBe(reason);
  });

  it('is other without an error', () => {
    expect(failureReason(null)).toBe('other');
    expect(failureReason('')).toBe('other');
  });

  it("isn't moved by notes added after the failure", () => {
    expect(failureReason("The runner stopped while OpenCode was working on this run. Not saved: /Finance/plan.md (too large). The branch otterflo/fix was not pushed.")).toBe(
      'runner_lost',
    );
  });

  it('only gives reasons the contract lists', () => {
    for (const [, error] of EXAMPLES) expect(FAILURE_REASONS).toContain(failureReason(error));
  });
});
