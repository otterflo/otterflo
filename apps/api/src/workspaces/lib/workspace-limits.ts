// How many workspaces one person may own (WORKSPACES_PER_PERSON): each one makes room for runs on the
// deployment's models and sandboxes, so hosted Otterflo keeps the number small. Framework-free.

/** WORKSPACES_PER_PERSON on hosted Otterflo when unset. */
export const HOSTED_WORKSPACES_PER_PERSON = 3;

/** The limit: WORKSPACES_PER_PERSON (0: none), else 3 on hosted Otterflo and none on a self-hosted server. */
export function workspacesPerPersonOf(env: { WORKSPACES_PER_PERSON?: number; OTTERFLO_CLOUD_SERVICE_TOKEN?: string }): number | null {
  if (env.WORKSPACES_PER_PERSON !== undefined) return env.WORKSPACES_PER_PERSON > 0 ? env.WORKSPACES_PER_PERSON : null;
  return env.OTTERFLO_CLOUD_SERVICE_TOKEN ? HOSTED_WORKSPACES_PER_PERSON : null;
}

export function workspaceLimitMessage(limit: number): string {
  return `You own ${limit} ${limit === 1 ? 'workspace' : 'workspaces'}, the most one person can own on this server.`;
}
