import type { AgentRef, Version } from "@/lib/storage/types";
import { pendingAgentChanges, type AgentChanges } from "@/features/files/review";

/*
 * Keep and Rewind for a design (contracts/design.md, "Keep and Rewind"; W106). An agent's changes
 * are the versions of the design's files written by an agent since the person last reviewed each
 * file. The bar counts the new and changed artboards; the manifest rides along without counting.
 */

/** One of the design's files with an agent's changes waiting. */
export interface ReviewItem {
  nodeId: string;
  /** The artboard's id; null for design.json. */
  artboard: string | null;
  changes: AgentChanges;
}

export interface DesignReview {
  items: ReviewItem[];
  /** Artboards the agent made. */
  created: number;
  /** Artboards it changed. */
  changed: number;
  agent: AgentRef | null;
}

export interface ReviewInput {
  nodeId: string;
  artboard: string | null;
  versions: readonly Version[];
  /** The newest version the person reviewed (kept or rewound), from the server or this device. */
  reviewed: number | null;
}

/**
 * The design's review for `viewerId`: only changes an agent made for them, not kept or rewound.
 * Someone else's agent changes aren't theirs to keep, so they get no items (and no bar). With no
 * `viewerId`, everyone's: the marks anyone sees.
 */
export function designReview(files: readonly ReviewInput[], viewerId?: string): DesignReview {
  const items: ReviewItem[] = [];
  for (const file of files) {
    const changes = pendingAgentChanges(file.versions, file.reviewed, viewerId);
    if (changes) items.push({ nodeId: file.nodeId, artboard: file.artboard, changes });
  }
  const artboards = items.filter((item) => item.artboard !== null);
  return {
    items,
    created: artboards.filter((item) => item.changes.baseVersion === null).length,
    changed: artboards.filter((item) => item.changes.baseVersion !== null).length,
    agent: items[0]?.changes.agent ?? null,
  };
}

/** The bar's words: "1 new artboard", "3 changes", "2 new artboards · 1 change". */
export function reviewSummary(review: Pick<DesignReview, "created" | "changed">): string {
  const parts: string[] = [];
  if (review.created > 0) parts.push(review.created === 1 ? "1 new artboard" : `${review.created} new artboards`);
  if (review.changed > 0) parts.push(review.changed === 1 ? "1 change" : `${review.changed} changes`);
  return parts.join(" · ") || "1 change";
}

/** What Rewind does to one file: back to the version before the agent's, or a soft delete of a file it made. */
export type RewindAction =
  | { kind: "restore"; nodeId: string; version: number; latest: number; agent: AgentRef }
  | { kind: "delete"; nodeId: string; latest: number; agent: AgentRef };

export function rewindActions(review: DesignReview): RewindAction[] {
  return review.items.map((item) =>
    item.changes.baseVersion === null
      ? { kind: "delete", nodeId: item.nodeId, latest: item.changes.latestVersion, agent: item.changes.agent }
      : { kind: "restore", nodeId: item.nodeId, version: item.changes.baseVersion, latest: item.changes.latestVersion, agent: item.changes.agent },
  );
}

/** The newest reviewed version of a file: the server's review or this device's Keep, whichever is newer. */
export function reviewedVersion(server: number | null | undefined, local: number | null | undefined): number | null {
  const values = [server, local].filter((value): value is number => typeof value === "number");
  return values.length > 0 ? Math.max(...values) : null;
}
