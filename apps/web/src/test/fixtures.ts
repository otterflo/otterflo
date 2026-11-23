import type { StorageToken } from "@/lib/api/types";
import type { FeedEvent, StorageNode, TreeResponse } from "@/lib/storage/types";

export const WORKSPACE_ID = "0b9c6c1e-0000-4000-8000-000000000001";

const priya = { userId: "u_priya", name: "Priya Shah", agent: null };

/** A storage node with sensible defaults; `path` is whatever the server would send. */
export function node(partial: Partial<StorageNode> & Pick<StorageNode, "id" | "name">): StorageNode {
  const kind = partial.kind ?? (partial.name.includes(".") ? "file" : "folder");
  return {
    parentId: null,
    rootId: partial.parentId ? "root" : partial.id,
    kind,
    path: `/${partial.name}`,
    size: kind === "file" ? 10 : null,
    version: kind === "file" ? 1 : null,
    mediaType: kind === "file" ? "text/markdown" : null,
    contentHash: kind === "file" ? "a".repeat(64) : null,
    createdAt: "2026-11-20T09:00:00.000Z",
    updatedAt: "2026-11-20T09:00:00.000Z",
    updatedBy: priya,
    ...partial,
  };
}

/**
 * A small workspace:
 *
 *   /Marketing            (m)
 *   /Marketing/Launch     (m-launch)
 *   /Marketing/Launch/plan.md (plan)
 *   /Marketing/brief.md   (brief)
 *   /Sales                (s)
 *   /Sales/Q4 pipeline.csv (pipeline)
 */
export function sampleNodes(): StorageNode[] {
  return [
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "m-launch", name: "Launch", kind: "folder", parentId: "m", rootId: "m", path: "/Marketing/Launch" }),
    node({ id: "plan", name: "plan.md", parentId: "m-launch", rootId: "m", path: "/Marketing/Launch/plan.md", version: 3 }),
    node({ id: "brief", name: "brief.md", parentId: "m", rootId: "m", path: "/Marketing/brief.md" }),
    node({ id: "s", name: "Sales", kind: "folder" }),
    node({ id: "pipeline", name: "Q4 pipeline.csv", parentId: "s", rootId: "s", path: "/Sales/Q4 pipeline.csv" }),
  ];
}

export function fullTree(nodes: StorageNode[] = sampleNodes(), cursor = "10"): TreeResponse {
  return { cursor, full: true, nodes, removed: [] };
}

/** A change event as the feed sends it; `fromRootId` is null, as on every event but a move between roots. */
export function event(partial: Partial<FeedEvent> & Pick<FeedEvent, "seq" | "nodeId" | "kind">): FeedEvent {
  return {
    workspaceId: WORKSPACE_ID,
    rootId: "m",
    fromRootId: null,
    parentId: "m",
    nodeKind: "file",
    name: `${partial.nodeId}.md`,
    path: `/Marketing/${partial.nodeId}.md`,
    version: 1,
    by: priya,
    at: "2026-11-21T12:00:00.000Z",
    ...partial,
  };
}

function base64url(value: unknown): string {
  return btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** An unsigned JWT with the given claims (the client never verifies tokens). */
export function jwt(claims: Record<string, unknown>): string {
  return `${base64url({ alg: "EdDSA", typ: "JWT", kid: "k1" })}.${base64url(claims)}.signature`;
}

/** A storage token as `POST /v1/workspaces/:id/storage-token` returns it, living `lifetimeS` seconds from `nowMs`. */
export function storageToken(nowMs: number, lifetimeS = 600, id = "t1"): StorageToken {
  const iat = Math.floor(nowMs / 1000);
  return {
    token: jwt({ iss: "otterflo-api", aud: "otterflo-storage", sub: "u_priya", ws: WORKSPACE_ID, iat, exp: iat + lifetimeS, jti: id }),
    expiresAt: new Date((iat + lifetimeS) * 1000).toISOString(),
    storageUrl: "http://localhost:4303",
  };
}

export function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
  });
}
