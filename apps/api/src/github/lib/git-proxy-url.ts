// The git proxy's address in a run's repos (contracts/run-locations.md, "Repos on a server").
// Framework-free.

/** The placeholder GIT_PROXY_PUBLIC_URL may hold for the run's id: `https://{run}.git.run.otterflo.com`. */
export const RUN_PLACEHOLDER = '{run}';

/**
 * A repo's remote on the git proxy for one run. Each `{run}` in the proxy's address becomes the
 * run's id, so a server's run reaches a hostname of its own (`<run id>.git.run.otterflo.com`),
 * which the proxy checks against the run's token; an address without it is used as it is.
 */
export function gitProxyUrl(proxy: string, runId: string, repo: string): string {
  const base = proxy.split(RUN_PLACEHOLDER).join(runId.toLowerCase()).replace(/\/+$/, '');
  return `${base}/${repo}.git`;
}
