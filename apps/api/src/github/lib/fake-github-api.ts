import type { GithubActor } from './github-actor.js';
import type { GithubRequest } from './github-calls.js';

// The fake GitHub's route table for the pull request page (contracts/pull-request-review.md,
// "GitHub calls"): what `fake`'s GithubCalls answers, each write recorded with `by: "app"` or the
// person's login (contracts/github-accounts.md, "Calls as a person or the App").

/** Seeds the fake's pull requests, reviews, threads and checks for a test. */
// stream R fills this in (specs/pull-request-review.md)
export function seedPulls(_seed: unknown): void {}

/** The fake's answer to one call, or null when no route of the table handles it. */
// stream R fills this in (specs/pull-request-review.md)
export function handle(_state: unknown, _actor: GithubActor, _request: GithubRequest): { status: number; body: unknown } | null {
  return null;
}
