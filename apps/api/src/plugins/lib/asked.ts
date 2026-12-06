// Agents asked for (contracts/plugins.md, "Agents asked for"): which providers runs needed and
// had no account for, ranked for the Plugins home. Framework-free.

/** How far back asks count. */
export const ASKED_DAYS = 30;
/** The most providers the shelf lists. */
export const ASKED_MAX = 12;

/** One run's ask for one provider (`plugin_asks`). */
export interface AskRow {
  provider: string;
  runId: string;
  /** The run's newest call that asked. */
  lastAt: Date;
}

export interface AskedProvider {
  provider: string;
  /** How many runs asked, whoever's. */
  runs: number;
  lastAt: Date;
  /** Its asks, newest first, for finding the newest run the caller can open. */
  asks: AskRow[];
}

/**
 * The providers asked for in the last `days`, leaving out the ones the caller has a plugin of
 * (`connected`): most runs first, then the newest ask, then the provider's name. A run counts once
 * per provider, however often it asked.
 */
export function rankAsked(
  rows: readonly AskRow[],
  options: { connected: ReadonlySet<string>; now: Date; nameOf: (provider: string) => string; days?: number; max?: number },
): AskedProvider[] {
  const since = options.now.getTime() - (options.days ?? ASKED_DAYS) * 86_400_000;
  const byProvider = new Map<string, Map<string, AskRow>>();
  for (const row of rows) {
    if (options.connected.has(row.provider) || row.lastAt.getTime() < since) continue;
    const runs = byProvider.get(row.provider) ?? new Map<string, AskRow>();
    const known = runs.get(row.runId);
    if (!known || known.lastAt < row.lastAt) runs.set(row.runId, row);
    byProvider.set(row.provider, runs);
  }
  const ranked = [...byProvider.entries()].map(([provider, runs]) => {
    const asks = [...runs.values()].sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime() || a.runId.localeCompare(b.runId));
    return { provider, runs: asks.length, lastAt: asks[0]!.lastAt, asks };
  });
  ranked.sort(
    (a, b) =>
      b.runs - a.runs ||
      b.lastAt.getTime() - a.lastAt.getTime() ||
      options.nameOf(a.provider).localeCompare(options.nameOf(b.provider), 'en', { sensitivity: 'base' }) ||
      a.provider.localeCompare(b.provider),
  );
  return ranked.slice(0, options.max ?? ASKED_MAX);
}
