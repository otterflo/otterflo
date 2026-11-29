// The runner's install script, as this deployment serves it (contracts/run-locations.md, "Install"):
// `apps/runner/scripts/install-runner.sh` with its `DEFAULT_API_URL=` line naming this API.
// Framework-free.

/** The line the script keeps its API's address on, the first of its kind. */
const DEFAULT_API_URL_LINE = /^DEFAULT_API_URL=.*$/m;

/** A value safe inside double quotes in `sh`: nothing that expands or ends the quotes. */
const SAFE_URL = /^https?:\/\/[A-Za-z0-9.:[\]_~%/-]+$/;

/**
 * The script with `DEFAULT_API_URL="<apiUrl>"`. Throws when the script has no such line, or the
 * address isn't a plain http(s) URL (it goes into a shell script).
 */
export function installScriptFor(script: string, apiUrl: string): string {
  const url = apiUrl.replace(/\/+$/, '');
  if (!SAFE_URL.test(url)) throw new Error(`The API's address can't go into the install script: ${url}`);
  if (!DEFAULT_API_URL_LINE.test(script)) throw new Error('The install script has no DEFAULT_API_URL= line.');
  return script.replace(DEFAULT_API_URL_LINE, `DEFAULT_API_URL="${url}"`);
}

/** Where the script is, from `apps/api/src/runner-codes/lib` (and `dist/…`, the same depth): `apps/runner/scripts`. */
export const DEFAULT_INSTALL_SCRIPT = new URL('../../../../runner/scripts/install-runner.sh', import.meta.url);

/** `RUNNER_INSTALL_SCRIPT`, a path to the script, for builds that put it elsewhere. */
export function installScriptPath(env: NodeJS.ProcessEnv = process.env): string | URL {
  return env.RUNNER_INSTALL_SCRIPT?.trim() || DEFAULT_INSTALL_SCRIPT;
}
