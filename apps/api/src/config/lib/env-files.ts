import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

/**
 * Development settings files (docs/development.md, "Environment variables"): the repository's root `.env`, then, while
 * people still have one, the API's old `apps/api/.env`. A value already in the environment always wins, and the root file
 * wins over the old one. The dev stack's containers get each root setting by name instead, and set OTTERFLO_ROOT_ENV=off so
 * none reads the whole root file through the bind mount (they still read the old file while it's there).
 *
 * Imported for its effect by the config module, and preloaded (`--import`) by the TypeORM and CLI scripts. Never in a
 * test run (isTestRun).
 */

/** The files, first one wins: the root `.env` (always first), then the old per-app one (src/ and dist/ alike). */
export const ENV_FILES = [
  fileURLToPath(new URL('../../../../../.env', import.meta.url)),
  // Fallback while settings move to the root .env (2026-11-30). Remove once nobody keeps apps/api/.env.
  fileURLToPath(new URL('../../../.env', import.meta.url)),
];

/** Sets each file's values that the environment doesn't have yet. Returns how many it set; never logs a value. */
export function loadEnvFiles(
  env: NodeJS.ProcessEnv = process.env,
  files: readonly string[] = ENV_FILES,
  read: (file: string) => string | null = readIfThere,
): number {
  const rootOff = env.OTTERFLO_ROOT_ENV?.trim().toLowerCase() === 'off';
  let set = 0;
  for (const [index, file] of files.entries()) {
    if (index === 0 && rootOff) continue;
    const text = read(file);
    if (text === null) continue;
    for (const [name, value] of Object.entries(parseEnv(text))) {
      if (env[name] !== undefined) continue;
      env[name] = value;
      set++;
    }
  }
  return set;
}

function readIfThere(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Tests never read anyone's settings files: unit and e2e runs see only what the suite sets (test/setup/test-app.ts) and
 * passes in. Vitest sets VITEST in its workers; the e2e app sets NODE_ENV=test before importing the API.
 */
export function isTestRun(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VITEST !== undefined || env.NODE_ENV === 'test';
}

if (!isTestRun()) loadEnvFiles();
