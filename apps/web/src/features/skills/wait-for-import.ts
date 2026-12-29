import type { SkillImport } from "./types";

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** It is looked at every second for the first minute, then every three. */
const TRIES_A_SECOND = 60;
/** About ten minutes. A server that was started again in the middle of one never ends it. */
const TRIES = 240;
/** Tries in a row that may fail: the network is gone for a moment. */
const FAILURES = 5;

/** Waits until an import has ended. Null when it still runs after ten minutes, which nobody can tell from one that never will. */
export async function waitForImport(read: () => Promise<SkillImport>, wait: (ms: number) => Promise<void> = pause): Promise<SkillImport | null> {
  let failures = 0;
  for (let tries = 0; tries < TRIES; tries++) {
    if (tries > 0) await wait(tries < TRIES_A_SECOND ? 1000 : 3000);
    try {
      const now = await read();
      if (now.status !== "running") return now;
      failures = 0;
    } catch (error) {
      failures += 1;
      if (failures >= FAILURES) throw error;
    }
  }
  return null;
}
