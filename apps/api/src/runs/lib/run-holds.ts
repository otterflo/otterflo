// The per-workspace sandbox limit (contracts/agent-runs.md, "Sandboxes per workspace"): its setting,
// its Redis keys, and which runs it counts. Framework-free.

/** WORKSPACE_SANDBOX_LIMIT on hosted Otterflo when unset. */
export const HOSTED_SANDBOX_LIMIT = 2;

/** A workspace's held runs: member the run id, score when it was made (ms), oldest first. */
export const heldKey = (workspaceId: string) => `otterflo:runs:held:${workspaceId}`;

/** The workspaces that have held runs, for the release sweep. */
export const HELD_WORKSPACES_KEY = 'otterflo:runs:held-workspaces';

/** The limit: WORKSPACE_SANDBOX_LIMIT (0: none), else 2 on hosted Otterflo and none on a self-hosted server. */
export function sandboxLimitOf(env: { WORKSPACE_SANDBOX_LIMIT?: number; OTTERFLO_CLOUD_SERVICE_TOKEN?: string }): number | null {
  if (env.WORKSPACE_SANDBOX_LIMIT !== undefined) return env.WORKSPACE_SANDBOX_LIMIT > 0 ? env.WORKSPACE_SANDBOX_LIMIT : null;
  return env.OTTERFLO_CLOUD_SERVICE_TOKEN ? HOSTED_SANDBOX_LIMIT : null;
}

/** PERSON_SANDBOX_LIMIT on hosted Otterflo when unset. */
export const HOSTED_PERSON_SANDBOX_LIMIT = 2;

/**
 * The limit per person, across their workspaces: PERSON_SANDBOX_LIMIT (0: none), else 2 on hosted
 * Otterflo and none on a self-hosted server. A person who makes more workspaces gets no more places.
 */
export function personSandboxLimitOf(env: { PERSON_SANDBOX_LIMIT?: number; OTTERFLO_CLOUD_SERVICE_TOKEN?: string }): number | null {
  if (env.PERSON_SANDBOX_LIMIT !== undefined) return env.PERSON_SANDBOX_LIMIT > 0 ? env.PERSON_SANDBOX_LIMIT : null;
  return env.OTTERFLO_CLOUD_SERVICE_TOKEN ? HOSTED_PERSON_SANDBOX_LIMIT : null;
}

/**
 * Whether a run takes one of this server's own sandboxes, so the limit counts it: not a remote
 * runner's run (its own machine), nor a run on a person's cloud machine (one box of theirs).
 */
export function holdsSandbox(run: { runnerId: string | null; sandbox: unknown }): boolean {
  if (run.runnerId) return false;
  return (run.sandbox as { kind?: unknown } | null)?.kind !== 'machine';
}
