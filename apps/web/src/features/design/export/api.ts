import { env } from "@/env";
import { errorFromResponse, networkError } from "@/lib/http/errors";
import { dispositionName, type ExportFormat, type ExportScale } from "./files";

/*
 * `POST /v1/workspaces/:id/designs/:nodeId/export` (contracts/design.md, "Screenshots and
 * export"). Without `saveTo` it answers the file itself (one image, a zip of them, a PDF or a
 * .pptx); with `saveTo` it writes the files as the caller and answers where they went. Exports
 * draw live values as the caller sees them.
 */

export interface ExportInput {
  artboards?: string[];
  format: ExportFormat;
  scale?: ExportScale;
  /** A folder's workspace path. */
  saveTo?: string;
}

export type ExportResult =
  | { kind: "file"; blob: Blob; name: string | null }
  | { kind: "saved"; files: Array<{ path: string; nodeId: string }> };

export async function exportDesign(workspaceId: string, designNodeId: string, input: ExportInput, signal?: AbortSignal): Promise<ExportResult> {
  const url = `${env.apiUrl.replace(/\/+$/, "")}/v1/workspaces/${encodeURIComponent(workspaceId)}/designs/${encodeURIComponent(designNodeId)}/export`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: input.saveTo ? "application/json" : "*/*" },
      body: JSON.stringify(input),
      signal,
    });
  } catch (cause) {
    throw networkError("api", cause);
  }
  if (!response.ok) throw await errorFromResponse("api", response);
  if (input.saveTo) {
    const body = (await response.json()) as { files?: Array<{ path: string; nodeId: string }> };
    return { kind: "saved", files: body.files ?? [] };
  }
  return { kind: "file", blob: await response.blob(), name: dispositionName(response.headers.get("Content-Disposition")) };
}

/** Saves a blob on the computer under a name, through a link the page clicks. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
