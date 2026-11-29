// The API's run locations settings (contracts/run-locations.md, "Settings"), read from the
// environment once. Framework-free.

export interface RunLocationEnv {
  /** How long an away place has to claim a run before it is rerouted. */
  claimWithinSeconds: number;
  /** How many times a run is rerouted at most; then it waits where it is. */
  maxReroutes: number;
}

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new Error(`must be a whole number from ${min} to ${max}, not "${value}"`);
  return parsed;
}

/** `CLAIM_WITHIN_SECONDS` (default 30) and `MAX_REROUTES` (default 3). A bad value stops the API, saying which. */
export function readRunLocationEnv(env: NodeJS.ProcessEnv = process.env): RunLocationEnv {
  const read = (name: string, fallback: number, min: number, max: number) => {
    try {
      return int(env[name], fallback, min, max);
    } catch (error) {
      throw new Error(`${name} ${(error as Error).message}.`);
    }
  };
  return { claimWithinSeconds: read('CLAIM_WITHIN_SECONDS', 30, 5, 3_600), maxReroutes: read('MAX_REROUTES', 3, 0, 20) };
}
