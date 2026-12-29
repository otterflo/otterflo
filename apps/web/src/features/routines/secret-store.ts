/*
 * Things a Routines page hands the next one in memory only, never in an address or storage:
 *
 * - A webhook secret is shown once (contracts/routines.md, "Webhook"): on the create, a rotation
 *   or a take-over. The page that made it puts it here and opens the routine's page, which takes
 *   it and shows it until the person leaves. A reload loses it, as it should.
 * - A routine an agent proposed in a chat, for its settings to open with before it is made.
 */

const secrets = new Map<string, string>();

export const shownSecrets = {
  put(routineId: string, secret: string) {
    secrets.set(routineId, secret);
  },
  /** The secret waiting for the routine's page, if any. The page forgets it once it holds it. */
  peek(routineId: string): string | null {
    return secrets.get(routineId) ?? null;
  },
  forget(routineId: string) {
    secrets.delete(routineId);
  },
};

const proposals = new Map<string, unknown>();

export const proposalStore = {
  put(key: string, input: unknown) {
    proposals.set(key, input);
  },
  get(key: string): unknown {
    return proposals.get(key);
  },
};
