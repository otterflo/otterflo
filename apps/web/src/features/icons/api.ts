import { api } from "@/lib/api";
import type { UploadType } from "./crop";

/*
 * Item icons on the product API (contracts/icons-and-design-links.md, "Routes"). Icons are set by
 * people only: the API refuses keys and run tokens, and no agent tool sets one.
 */

export interface IconUpload {
  id: string;
  mediaType: string;
  /** The image route, absolute. */
  url: string;
  createdAt: string;
  /** Null for an upload whose person the API no longer knows. */
  createdBy: { userId: string; name: string } | null;
}

export interface SetIconResult {
  nodeId: string;
  icon: string | null;
  savedIn: "task" | "project" | "design" | "team" | "table";
}

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export const iconsApi = {
  /** Every icon set in the workspace on nodes the caller may see. */
  list: (workspaceId: string) => api.request<{ icons: Array<{ nodeId: string; icon: string }> }>("GET", `${ws(workspaceId)}/icons`),
  /** Sets (or with null clears) a node's icon, where it belongs: its file, or the icons table. */
  set: (workspaceId: string, nodeId: string, icon: string | null) =>
    api.request<SetIconResult>("PUT", `${ws(workspaceId)}/icons/${encodeURIComponent(nodeId)}`, { icon }),
  uploads: (workspaceId: string) => api.request<{ uploads: IconUpload[] }>("GET", `${ws(workspaceId)}/icons/uploads`),
  upload: (workspaceId: string, input: { mediaType: UploadType; data: string }) =>
    api.request<IconUpload>("POST", `${ws(workspaceId)}/icons/uploads`, input),
};

/** The image route of an upload, for an icon value that names it (the list may not hold it yet). */
export function uploadUrl(apiUrl: string, workspaceId: string, uploadId: string): string {
  return `${apiUrl.replace(/\/+$/, "")}${ws(workspaceId)}/icons/uploads/${encodeURIComponent(uploadId)}`;
}
