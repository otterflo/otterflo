import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { StorageClient } from "@/lib/storage/client";
import type { Version } from "@/lib/storage/types";
import { parseDelimited } from "./delimited";
import type { FileKind } from "./file-kinds";

/*
 * File contents and history, cached by version. A version never changes, so its content is
 * cached for the life of the page; a new version is a new key.
 */

const filesKey = (workspaceId: string, nodeId: string) => ["files", workspaceId, nodeId] as const;

export function fileTextQuery(storage: StorageClient, workspaceId: string, nodeId: string, version: number | null) {
  return queryOptions({
    queryKey: [...filesKey(workspaceId, nodeId), "text", version] as const,
    queryFn: ({ signal }) => storage.getText(nodeId, { version: version ?? undefined, signal }),
    staleTime: version === null ? 0 : Infinity,
    gcTime: 5 * 60_000,
  });
}

export function fileBlobQuery(storage: StorageClient, workspaceId: string, nodeId: string, version: number | null) {
  return queryOptions({
    queryKey: [...filesKey(workspaceId, nodeId), "blob", version] as const,
    queryFn: ({ signal }) => storage.getContent(nodeId, { version: version ?? undefined, signal }),
    staleTime: version === null ? 0 : Infinity,
    gcTime: 2 * 60_000,
  });
}

/** A file's versions, newest first. Keyed by the newest version, so a new one refetches. */
export function versionsQuery(storage: StorageClient, workspaceId: string, nodeId: string, latest: number | null) {
  return queryOptions({
    queryKey: [...filesKey(workspaceId, nodeId), "versions", latest] as const,
    queryFn: () => storage.listVersions(nodeId),
    staleTime: 30_000,
  });
}

/** Rows of a sheet version: CSV and TSV as text, XLSX through read-excel-file (loaded on demand). */
export function sheetRowsQuery(
  storage: StorageClient,
  workspaceId: string,
  nodeId: string,
  version: number | null,
  kind: FileKind,
) {
  return queryOptions({
    queryKey: [...filesKey(workspaceId, nodeId), "sheet", version] as const,
    queryFn: async ({ signal }): Promise<string[][]> => {
      if (kind === "xlsx") {
        const { blob } = await storage.getContent(nodeId, { version: version ?? undefined, signal });
        const { default: readXlsxFile } = await import("read-excel-file/browser");
        const sheets = await readXlsxFile(blob);
        const first = sheets[0];
        return (first?.data ?? []).map((row) => row.map(sheetCellText));
      }
      const { text } = await storage.getText(nodeId, { version: version ?? undefined, signal });
      return parseDelimited(text, kind === "tsv" ? "\t" : ",");
    },
    staleTime: version === null ? 0 : Infinity,
    gcTime: 5 * 60_000,
  });
}

/** A spreadsheet cell as text: dates as YYYY-MM-DD, empty cells as "". */
function sheetCellText(cell: unknown): string {
  if (cell === null || cell === undefined) return "";
  if (cell instanceof Date) return Number.isNaN(cell.getTime()) ? "" : cell.toISOString().slice(0, 10);
  return String(cell);
}

/** An object URL for a blob, revoked when the blob changes or the component goes away. */
export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

/** The versions query, for a file that is open. */
export function useVersions(storage: StorageClient | null, workspaceId: string, nodeId: string, latest: number | null, enabled = true) {
  return useQuery({
    ...versionsQuery(storage as StorageClient, workspaceId, nodeId, latest),
    enabled: enabled && storage !== null,
  });
}

export type { Version };
