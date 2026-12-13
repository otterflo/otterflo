import { pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import type { AgentRef } from "@/lib/storage/types";

/*
 * Everything waiting for one person's Keep or Rewind (To review): each file whose newest version
 * an agent made for them and that they haven't reviewed, grouped by the run that made it (the
 * version's `createdBy.runId`, which the tree has as the file's `updatedBy.runId`), or by agent for
 * changes from before runs were recorded. Another person's agent changes wait for that person, so
 * they never show here. Plain TypeScript.
 */

export interface ReviewFile {
  nodeId: string;
  node: TreeNode;
  name: string;
  path: string;
  /** The agent's newest version: what Keep marks reviewed. */
  version: number;
  /**
   * The newest version the person reviewed (kept, or the one Rewind restored), when known: the
   * agent's changes are the versions after it (features/files/review.ts, pendingAgentChanges).
   */
  reviewed?: number | null;
  agent: AgentRef;
  /** The run that made it, or null for changes from before runs were recorded. */
  runId: string | null;
  device: string | null;
  updatedAt: string;
}

export interface ReviewGroup {
  /** `run:<id>`, or `agent:<id>` for changes without a run. */
  key: string;
  runId: string | null;
  agent: AgentRef;
  files: ReviewFile[];
}

/** The key a file's changes group under: their run, else their agent. */
export function reviewKeyOf(author: { agent?: AgentRef | null; runId?: string | null }): string | null {
  if (!author.agent) return null;
  return author.runId ? `run:${author.runId}` : `agent:${author.agent.id}`;
}

/**
 * The files waiting for `viewerId`, newest first. `reviewed` is the newest version they reviewed
 * of each file (this device's Keep or the server's record, whichever is newer).
 */
export function reviewFiles(tree: TreeState, viewerId: string, reviewed: (nodeId: string) => number | null): ReviewFile[] {
  if (!tree.loaded || !viewerId) return [];
  const files: ReviewFile[] = [];
  for (const node of tree.nodes.values()) {
    if (node.kind !== "file") continue;
    const by = node.updatedBy;
    const version = node.version ?? null;
    if (!by?.agent || by.userId !== viewerId || version === null) continue;
    const kept = reviewed(node.id);
    if (kept !== null && kept >= version) continue;
    files.push({
      nodeId: node.id,
      node,
      name: node.name,
      path: pathOf(tree, node.id) ?? node.path,
      version,
      reviewed: kept,
      agent: by.agent,
      runId: by.runId ?? null,
      device: by.device ?? null,
      updatedAt: node.updatedAt,
    });
  }
  return files.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.path.localeCompare(b.path));
}

/** The files by run (or agent), the group with the newest change first. */
export function groupReviewFiles(files: readonly ReviewFile[]): ReviewGroup[] {
  const groups = new Map<string, ReviewGroup>();
  for (const file of files) {
    const key = file.runId ? `run:${file.runId}` : `agent:${file.agent.id}`;
    const group = groups.get(key);
    if (group) group.files.push(file);
    else groups.set(key, { key, runId: file.runId, agent: file.agent, files: [file] });
  }
  return [...groups.values()];
}

/**
 * Whether anything of a run still waits for the person's Keep or Rewind: a file whose newest
 * version it made, or one of its agent's from before runs were recorded (no run to group by). A
 * run whose files were all kept, rewound or changed since (by the person, or by a later run, where
 * they wait now) has nothing left. This is what Review opens, so screens that offer Review ask it.
 */
export function runWaits(files: readonly ReviewFile[], runId: string, agentId: string | null): boolean {
  return files.some((file) => file.runId === runId || (file.runId === null && agentId !== null && file.agent.id === agentId));
}

/** The candidates to ask the server about: files an agent changed for the person that this device hasn't kept. */
export function reviewCandidates(tree: TreeState, viewerId: string, keptHere: (nodeId: string) => number | null): string[] {
  return reviewFiles(tree, viewerId, keptHere)
    .map((file) => file.nodeId)
    .sort();
}
