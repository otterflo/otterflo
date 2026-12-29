import { useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { sheetCount } from "@/features/changes/picture-sheet";
import { fileTextQuery, sheetRowsQuery } from "@/features/files/content";
import { diffTextHunks } from "@/features/files/diff";
import { fileKind } from "@/features/files/file-kinds";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import type { Measure } from "./change-rows";

/*
 * The number on a changed page's or sheet's card ("2 changes"): what is different between the version
 * before the run and the one it left. Both are read once the card has been on screen, and kept, as a
 * version never changes.
 */

/** Whether an element has been on screen, or near it: a ref for it, and the answer. */
export function useSeen(): [(element: Element | null) => void, boolean] {
  const [element, setElement] = useState<Element | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || !element) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, seen]);
  return [setElement, seen];
}

type Rows = readonly (readonly string[])[];

/** How many changes there are between two versions; null when nothing is different, or nothing says how much. */
export function countBetween(before: string | Rows, after: string | Rows): number | null {
  if (typeof before === "string" && typeof after === "string") return diffTextHunks(before, after).length || null;
  if (typeof before === "string" || typeof after === "string") return null;
  return sheetCount(before, after) || null;
}

/** `measureTags`' count: undefined while it is read (`seen`: it may be), null when it can't be. */
export function useChangeCount(measure: Measure, seen: boolean): number | null | undefined {
  const { workspace } = useActiveWorkspace();
  const storage = useWorkspaceStorage()?.storage ?? null;
  const from = measure.by === "versions" ? measure : null;
  const versions = from ? [from.file.baseVersion, from.file.version] : [];
  const read = { enabled: Boolean(storage && seen), retry: false };
  const [before, after] = useQueries({
    queries: versions.map((version) =>
      from!.read === "sheet"
        ? { ...sheetRowsQuery(storage as StorageClient, workspace.id, from!.file.nodeId, version, fileKind(from!.file.path)), ...read }
        : { ...fileTextQuery(storage as StorageClient, workspace.id, from!.file.nodeId, version), ...read },
    ),
  });
  const [was, is] = [contentOf(before?.data), contentOf(after?.data)];
  const failed = Boolean(before?.isError || after?.isError);
  const count = useMemo(() => (was === undefined || is === undefined ? undefined : countBetween(was, is)), [was, is]);
  return from && failed ? null : count;
}

const contentOf = (data: { text: string } | string[][] | undefined): string | string[][] | undefined => (data === undefined || Array.isArray(data) ? data : data.text);
