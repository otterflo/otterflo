import { api } from "@/lib/api";

/*
 * `POST /v1/workspaces/:id/designs` (contracts/design.md, "Making a design"): writes
 * `<name>/` in the folder as the caller, with its design.json and the template's artboards. The
 * name is used as given. A name in use (by a design or by any other folder) answers 409.
 */

export interface CreateDesignInput {
  /** The folder's workspace path, such as `/Marketing/Spring launch`. */
  folder: string;
  /** The folder's name, as typed. */
  name: string;
  template?: string;
  /** A CAD model or a PCB (no template); missing: a design of artboards. */
  kind?: "ui" | "cad" | "pcb";
}

export interface CreatedDesign {
  nodeId: string;
  path: string;
  kind?: "ui" | "cad" | "pcb";
  artboards: unknown[];
  files?: string[];
}

export function createDesign(workspaceId: string, input: CreateDesignInput): Promise<CreatedDesign> {
  return api.request<CreatedDesign>("POST", `/v1/workspaces/${encodeURIComponent(workspaceId)}/designs`, input);
}
