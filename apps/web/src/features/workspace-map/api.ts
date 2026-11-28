/**
 * The workspace map through the product API (contracts/workspace-map.md): the folders the person
 * can open, with what is in each, its note, its databases and repositories. The map page (W116)
 * reads it; agents read the same map before they start.
 */
import { queryOptions } from "@tanstack/react-query";
import { env } from "@/env";
import { api } from "@/lib/api";
import { errorFromResponse, networkError } from "@/lib/http/errors";

export interface MapCounts {
  folders: number;
  files: number;
  documents: number;
  tasks: number;
  designs: number;
  code: number;
  data: number;
  images: number;
  media: number;
  other: number;
}

export interface MapDatabase {
  id: string;
  name: string;
  kind: string;
  status: string;
  tables: number;
}

export interface MapRepo {
  /** owner/name */
  repo: string;
  defaultBranch: string | null;
  build: string | null;
  test: string | null;
}

/** A folder of the map ("A folder" in the contract). */
export interface MapFolder {
  kind: "folder" | "repo";
  name: string;
  path: string;
  team: { id: string; name: string; key: string } | null;
  project: boolean;
  counts: MapCounts;
  size: number;
  lastActivity: { at: string; by: string } | null;
  note: { file: string; lines: string[] } | null;
  keyFiles: Array<{ name: string; size: number | null; updatedAt: string }>;
  databases: MapDatabase[];
  repo: MapRepo | null;
  /** Reserved for a one-line summary later; always null. */
  summary: null;
  children: MapFolder[] | null;
}

export interface WorkspaceMap {
  path: string;
  depth: number;
  builtAt: string;
  /** The storage cursor it was built at. */
  cursor: string;
  truncated: boolean;
  folder: MapFolder;
}

const mapPath = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}/map`;

export const mapKeys = {
  map: (workspaceId: string) => ["workspaces", workspaceId, "map"] as const,
};

/** The team folders and their folders: what the map page shows. */
export const workspaceMapQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: mapKeys.map(workspaceId),
    queryFn: () => api.request<WorkspaceMap>("GET", `${mapPath(workspaceId)}?depth=2`),
    staleTime: 15_000,
  });

/** The map as agents read it (Markdown, at most about 2,000 tokens). */
export async function workspaceMapMarkdown(workspaceId: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${env.apiUrl}${mapPath(workspaceId)}?format=markdown`, { credentials: "include", headers: { Accept: "text/markdown" } });
  } catch (cause) {
    throw networkError("api", cause);
  }
  if (!response.ok) throw await errorFromResponse("api", response);
  return response.text();
}
