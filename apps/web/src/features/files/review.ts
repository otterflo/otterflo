import { authorDevice } from "@/lib/storage/authors";
import type { AgentRef, Version } from "@/lib/storage/types";

/**
 * An agent's changes waiting for Keep or Rewind (W05): the newest versions of a file, all made
 * by one agent for one person, after the last version someone kept.
 */
export interface AgentChanges {
  agent: AgentRef;
  userId: string;
  userName: string;
  /**
   * The device the newest of them was made on ("Alex's Mac"), for Claude Code in the desktop
   * app; null otherwise. Only a label: the changes are grouped by agent and person alone.
   */
  device?: string | null;
  /** The agent's versions, newest first. */
  versions: Version[];
  /** The version before them: Rewind restores it. Null when the agent created the file. */
  baseVersion: number | null;
  latestVersion: number;
}

function sameAgentAuthor(a: Version, b: Version): boolean {
  return a.createdBy.userId === b.createdBy.userId && a.createdBy.agent?.id === b.createdBy.agent?.id;
}

/**
 * The agent's pending changes, or null when the newest version is a person's (they wrote or
 * rewound it) or was kept or rewound. `keptVersion` is the newest version the person reviewed.
 * With `viewerId`, only changes an agent made for that person: Keep and Rewind are theirs alone
 * (the run's person), so anyone else gets null and sees only who changed the file.
 */
export function pendingAgentChanges(versions: readonly Version[], keptVersion: number | null, viewerId?: string | null): AgentChanges | null {
  const sorted = [...versions].sort((a, b) => b.version - a.version);
  const latest = sorted[0];
  const agent = latest?.createdBy.agent;
  if (!latest || !agent) return null;
  if (viewerId !== undefined && latest.createdBy.userId !== viewerId) return null;
  if (keptVersion !== null && keptVersion >= latest.version) return null;

  const run: Version[] = [];
  for (const version of sorted) {
    if (keptVersion !== null && version.version <= keptVersion) break;
    if (!sameAgentAuthor(version, latest)) break;
    run.push(version);
  }
  return {
    agent,
    userId: latest.createdBy.userId,
    userName: latest.createdBy.name,
    device: authorDevice(latest.createdBy),
    versions: run,
    baseVersion: sorted[run.length]?.version ?? null,
    latestVersion: latest.version,
  };
}

/** How long others see an agent's changes made for someone else marked: a day. */
export const OTHERS_SEE_CHANGES_MS = 24 * 60 * 60 * 1000;

/**
 * Whether someone other than the agent's person sees its changes marked (in a sheet or a design:
 * the marks only, never Keep or Rewind). File reviews are each person's own, so nobody else can
 * tell when the person kept them: for anyone else the marks last a day after the newest change.
 */
export function othersSeeChanges(changes: Pick<AgentChanges, "versions">, now: number): boolean {
  return recentForOthers(changes.versions[0]?.createdAt, now);
}

/** Whether a change made at `at` is new enough for others to see it marked; before loading a file's history, its node's `updatedAt`. */
export function recentForOthers(at: string | null | undefined, now: number): boolean {
  const time = at ? Date.parse(at) : Number.NaN;
  return Number.isFinite(time) && now - time < OTHERS_SEE_CHANGES_MS;
}

/**
 * Whether a file shows the "agent edited" dot without loading its history: its newest change
 * came from an agent, and that version wasn't kept. With `viewerId`, only when the agent worked
 * for that person: whether a Keep / Rewind bar can be theirs.
 */
export function showsAgentEdit(
  node: { kind: string; version?: number | null; updatedBy: { userId?: string; agent?: AgentRef | null } },
  keptVersion: number | null,
  viewerId?: string | null,
): boolean {
  if (node.kind !== "file" || !node.updatedBy.agent) return false;
  if (viewerId !== undefined && node.updatedBy.userId !== viewerId) return false;
  const version = node.version ?? null;
  return version === null || keptVersion === null || keptVersion < version;
}

/** Versions kept per file: `{ [nodeId]: version }`. */
export type KeptVersions = Readonly<Record<string, number>>;

/** Records Keep: the file's version `version` and everything before it are reviewed. */
export function keepVersion(kept: KeptVersions, nodeId: string, version: number): KeptVersions {
  if ((kept[nodeId] ?? 0) >= version) return kept;
  return { ...kept, [nodeId]: version };
}

/**
 * Records Keep for many files at once (Keep all): one new record, so the kept map is written once
 * rather than once per file. The same record when nothing is newer.
 */
export function keepVersions(kept: KeptVersions, entries: ReadonlyArray<{ nodeId: string; version: number }>): KeptVersions {
  let next = kept;
  for (const entry of entries) {
    if ((next[entry.nodeId] ?? 0) >= entry.version) continue;
    if (next === kept) next = { ...kept };
    (next as Record<string, number>)[entry.nodeId] = entry.version;
  }
  return next;
}

export function parseKept(value: unknown): KeptVersions {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, number> = {};
  for (const [nodeId, version] of Object.entries(value as Record<string, unknown>)) {
    if (typeof version === "number" && Number.isInteger(version) && version > 0) out[nodeId] = version;
  }
  return out;
}
