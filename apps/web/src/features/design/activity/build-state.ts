import { ACTIVE_FOR_MS, type DesignActivityEvent } from "./activity-state";

/*
 * The halftone build (W106, the founder's "Halftone" build style): the layers an agent writes
 * while the person watches arrive as an indigo dot screen, then resolve into the finished design
 * through a growing dot mask. This is which layer is in which phase, from the design's activity
 * stream: a `started` call's layers are "writing" (the dot screen); its `done`, or the next render
 * of the artboard that carries them, makes them "settling" (the mask grows over SETTLE_MS); then
 * they are cleared. Plain TypeScript: the canvas (canvas/artboard-host.tsx) puts the phases on the
 * live DOM as render-time attributes, never in the saved HTML.
 *
 * Only what an agent writes while the person watches: the stream replays its recent events when
 * it connects, and events from before the person started watching never build. Under reduced
 * motion nothing builds; layers simply appear.
 */

export type BuildPhase = "writing" | "settling";

/** How long the mask grows (the stylesheet's animation, canvas/artboard-html.ts). */
export const SETTLE_MS = 750;
/** A settling layer is cleared a moment after its mask is full, so the last frame shows whole. */
export const SETTLE_HOLD_MS = SETTLE_MS + 150;
/** Events remembered to tell a replay after a reconnect from new work. */
const SEEN_LIMIT = 200;

interface BuildEntry {
  phase: BuildPhase;
  /** When it entered the phase (ms, this tab's clock). */
  since: number;
}

type ArtboardEntries = ReadonlyMap<string, BuildEntry>;

export interface BuildState {
  /** When the person started watching (ms): events stamped before it (the stream's replay) never build. */
  watchingSince: number;
  /** Artboard → layer oid → its phase. */
  artboards: ReadonlyMap<string, ArtboardEntries>;
  /** The events already applied, so a reconnect's replay of them builds nothing twice. */
  seen: readonly string[];
}

export function emptyBuild(watchingSince: number): BuildState {
  return { watchingSince, artboards: new Map(), seen: [] };
}

function fingerprint(event: DesignActivityEvent): string {
  return [event.at, event.status, event.runId ?? "", event.agent.id, event.artboard ?? "", event.tool, event.oids.join(",")].join("|");
}

function withEntries(state: BuildState, artboard: string, entries: Map<string, BuildEntry>): ReadonlyMap<string, ArtboardEntries> {
  const artboards = new Map(state.artboards);
  if (entries.size === 0) artboards.delete(artboard);
  else artboards.set(artboard, entries);
  return artboards;
}

/** A `design.activity` event: `started` → writing, `done` → settling, `failed` → cleared. */
export function buildOnActivity(state: BuildState, event: DesignActivityEvent, options: { now: number; reducedMotion?: boolean }): BuildState {
  if (options.reducedMotion) return state;
  if (!event.artboard || event.oids.length === 0) return state;
  const at = Date.parse(event.at);
  // From before the person was watching: the replay on connect, or work done before they opened it.
  if (!Number.isFinite(at) || at < state.watchingSince) return state;
  const key = fingerprint(event);
  if (state.seen.includes(key)) return state;
  const entries = new Map(state.artboards.get(event.artboard) ?? []);
  for (const oid of event.oids) {
    if (event.status === "started") entries.set(oid, { phase: "writing", since: options.now });
    else if (event.status === "done") entries.set(oid, { phase: "settling", since: options.now });
    else entries.delete(oid);
  }
  return {
    watchingSince: state.watchingSince,
    artboards: withEntries(state, event.artboard, entries),
    seen: [...state.seen.slice(-(SEEN_LIMIT - 1)), key],
  };
}

/**
 * The artboard was drawn again: its writing layers that the new drawing carries settle. Settling
 * ones it carries start their mask again with it: the stream says `done` before the new HTML is
 * fetched and drawn, and a drawing makes new elements, so the mask runs its whole course on what
 * the agent wrote. A drawing adds nothing of its own, so a design's first render builds nothing.
 */
export function buildOnRender(state: BuildState, artboard: string, has: (oid: string) => boolean, now: number): BuildState {
  const current = state.artboards.get(artboard);
  if (!current) return state;
  let entries: Map<string, BuildEntry> | null = null;
  for (const [oid, entry] of current) {
    if (!has(oid) || (entry.phase === "settling" && entry.since === now)) continue;
    entries ??= new Map(current);
    entries.set(oid, { phase: "settling", since: now });
  }
  return entries ? { ...state, artboards: withEntries(state, artboard, entries) } : state;
}

/**
 * Time moves on: a settled layer is cleared, and a layer left writing for ACTIVE_FOR_MS (its
 * `done` never came) settles, so nothing stays hidden.
 */
export function expireBuild(state: BuildState, now: number): BuildState {
  let artboards: Map<string, ArtboardEntries> | null = null;
  for (const [artboard, current] of state.artboards) {
    let entries: Map<string, BuildEntry> | null = null;
    for (const [oid, entry] of current) {
      if (entry.phase === "settling" && now - entry.since >= SETTLE_HOLD_MS) {
        entries ??= new Map(current);
        entries.delete(oid);
      } else if (entry.phase === "writing" && now - entry.since >= ACTIVE_FOR_MS) {
        entries ??= new Map(current);
        entries.set(oid, { phase: "settling", since: now });
      }
    }
    if (!entries) continue;
    artboards ??= new Map(state.artboards);
    if (entries.size === 0) artboards.delete(artboard);
    else artboards.set(artboard, entries);
  }
  return artboards ? { ...state, artboards } : state;
}

/** When `expireBuild` next changes something (ms), or null when nothing is building. */
export function nextBuildChange(state: BuildState): number | null {
  let next: number | null = null;
  for (const entries of state.artboards.values()) {
    for (const entry of entries.values()) {
      const at = entry.since + (entry.phase === "settling" ? SETTLE_HOLD_MS : ACTIVE_FOR_MS);
      if (next === null || at < next) next = at;
    }
  }
  return next;
}

const NOTHING: ReadonlyMap<string, BuildPhase> = new Map();
const phaseCache = new WeakMap<ArtboardEntries, ReadonlyMap<string, BuildPhase>>();

/**
 * One artboard's layers and their phases, for the canvas to put on the DOM. The same map comes
 * back while the artboard's layers don't change, so an artboard nobody writes doesn't draw again.
 */
export function buildPhases(state: BuildState | null, artboard: string): ReadonlyMap<string, BuildPhase> {
  const entries = state?.artboards.get(artboard);
  if (!entries) return NOTHING;
  let phases = phaseCache.get(entries);
  if (!phases) {
    phases = new Map([...entries].map(([oid, entry]) => [oid, entry.phase]));
    phaseCache.set(entries, phases);
  }
  return phases;
}
