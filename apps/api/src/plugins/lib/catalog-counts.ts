// What each catalog entry can do, in counts, for the Plugins home's cards (contracts/plugins.md,
// "The catalog", `counts`). Framework-free.
import { GITHUB_TRIGGER_EVENTS } from '../../github/lib/github-types.js';

export interface AbilityCounts {
  /** APIs (or tools) that only read. */
  reads: number;
  /** APIs (or tools) that change something. */
  changes: number;
  /** Events it can start a routine on. */
  triggers: number;
}

/** GitHub's tools that only read, and those that change something (contracts/plugins.md, "A plugin's page"). */
export const GITHUB_READ_TOOLS = ['list_pull_requests', 'get_pull_request', 'get_checks', 'list_review_threads'] as const;
export const GITHUB_CHANGE_TOOLS = [
  'git_push',
  'open_pull_request',
  'comment_on_pull_request',
  'watch_pull_request',
  'reply_to_review_comment',
  'resolve_review_thread',
  'update_pull_request',
  'update_pull_request_branch',
] as const;
/** A database's tools: all three only read, and their rules apply to every database. */
export const DATABASE_READ_TOOLS = ['list_sources', 'describe_source', 'query_source'] as const;

export const GITHUB_COUNTS: AbilityCounts = { reads: GITHUB_READ_TOOLS.length, changes: GITHUB_CHANGE_TOOLS.length, triggers: GITHUB_TRIGGER_EVENTS.length };
export const DATABASE_COUNTS: AbilityCounts = { reads: DATABASE_READ_TOOLS.length, changes: 0, triggers: 0 };

/** A provider's APIs in counts: an API that never writes reads; any other changes something. */
export function countsOf(apis: ReadonlyArray<{ provider: string; writes: 'never' | 'always' | 'sometimes' | boolean }>, provider: string, triggers: number): AbilityCounts {
  let reads = 0;
  let changes = 0;
  for (const api of apis) {
    if (api.provider !== provider) continue;
    if (api.writes === 'never' || api.writes === false) reads += 1;
    else changes += 1;
  }
  return { reads, changes, triggers };
}
