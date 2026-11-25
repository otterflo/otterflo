import { api } from "@/lib/api";

/*
 * `POST /v1/workspaces/:id/designs` (contracts/design.md, "Making a design"): writes
 * `<name>.design` in the folder as the caller, with its manifest and the template's artboards.
 * A name in use answers 409.
 */

export interface CreateDesignInput {
  /** The folder's workspace path, such as `/Marketing/Spring launch`. */
  folder: string;
  /** With or without `.design`. */
  name: string;
  template?: string;
}

export interface CreatedDesign {
  nodeId: string;
  path: string;
  artboards: unknown[];
}

export function createDesign(workspaceId: string, input: CreateDesignInput): Promise<CreatedDesign> {
  return api.request<CreatedDesign>("POST", `/v1/workspaces/${encodeURIComponent(workspaceId)}/designs`, input);
}
