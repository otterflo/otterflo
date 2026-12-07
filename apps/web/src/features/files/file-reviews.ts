import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { AgentRef } from "@/lib/storage/types";

/*
 * File reviews on the server (contracts/product-api.md, "File reviews"): what each person kept or
 * rewound of an agent's changes, so a Keep follows them to other devices and the Inbox counts it.
 * This device's kept map (./files-store.ts) stays the first word; the server's record is the
 * second, and the newer of the two counts (`reviewedVersion`).
 */

export interface FileReview {
  nodeId: string;
  version: number;
  decision: "kept" | "rewound";
}

export interface FileReviewRecord {
  nodeId: string;
  version: number;
  decision: "kept" | "rewound";
  agent?: AgentRef | null;
  /** Rewind's version: the one it restored. */
  rewoundTo?: number;
}

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

/** Under the key the design review uses too, so a record refreshes both. */
export const fileReviewKeys = {
  all: (workspaceId: string) => ["file-reviews", workspaceId] as const,
  some: (workspaceId: string, nodeIds: readonly string[]) => ["file-reviews", workspaceId, nodeIds.join(",")] as const,
};

/**
 * After a Keep, a Rewind or Mark done: everything that says where reviews stand reads again, so a
 * kept or rewound file stops showing Review at once: the file reviews, the Inbox's reviews (and
 * its count) and Files Home's runs. Keys as strings, so this module needs none of those screens.
 */
export function refreshReviews(queryClient: Pick<QueryClient, "invalidateQueries">, workspaceId: string): void {
  void queryClient.invalidateQueries({ queryKey: fileReviewKeys.all(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId, "files-home"] });
  void queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId], predicate: (query) => query.queryKey.includes("inbox") && query.queryKey.includes("reviews") });
}

/** The person's own reviews of these files (at most 500 at once, as the API allows). */
export const fileReviewsQuery = (workspaceId: string, nodeIds: readonly string[]) =>
  queryOptions({
    queryKey: fileReviewKeys.some(workspaceId, nodeIds),
    queryFn: () =>
      api.request<FileReview[]>("GET", `${ws(workspaceId)}/file-reviews?nodeIds=${nodeIds.slice(0, 500).map(encodeURIComponent).join(",")}`),
    enabled: nodeIds.length > 0,
    staleTime: 30_000,
    retry: false,
  });

/** The newest reviewed version of a file: the server's review or this device's Keep, whichever is newer. */
export function reviewedVersion(server: number | null | undefined, local: number | null | undefined): number | null {
  const values = [server, local].filter((value): value is number => typeof value === "number");
  return values.length > 0 ? Math.max(...values) : null;
}

/**
 * Records Keep or Rewind for each file, one after another, so the Inbox's review counts follow.
 * Best effort: the kept map already holds the Keep, and a record that fails changes nothing the
 * person sees here. Answers how many were recorded.
 */
export async function recordFileReviews(
  workspaceId: string,
  records: readonly FileReviewRecord[],
  request: (method: string, path: string, body: unknown) => Promise<unknown> = (method, path, body) => api.request(method, path, body),
): Promise<number> {
  let recorded = 0;
  for (const record of records) {
    const body = {
      version: record.version,
      decision: record.decision,
      ...(record.agent ? { agent: record.agent } : {}),
      ...(record.rewoundTo !== undefined ? { rewoundTo: record.rewoundTo } : {}),
    };
    try {
      await request("PUT", `${ws(workspaceId)}/file-reviews/${encodeURIComponent(record.nodeId)}`, body);
      recorded += 1;
    } catch {
      // The local Keep stands; the Inbox catches up on the next one.
    }
  }
  return recorded;
}
