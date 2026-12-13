import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import type { TreeState } from "@/lib/tree/tree-state";
import { fileTextQuery, sheetRowsQuery, versionsQuery } from "@/features/files/content";
import { fileKind } from "@/features/files/file-kinds";
import { pageStem } from "@/features/files/display-name";
import { pendingAgentChanges } from "@/features/files/review";
import { artboardChange, changeLine, pageChange, sheetChange, textChange, type ChangeSummary } from "./change-lines";
import { changeSource, designArtboards, type ReviewRow } from "./review-rows";
import { folderLabel } from "./format";

/*
 * A review card row's line, read lazily (./change-lines.ts says it): once the row has been on
 * screen, the file's versions, then the version before the agent's changes and its newest, each
 * cached by version (features/files/content.ts) so a file already open costs nothing more. Until
 * they are in, or when they can't be read, the card says what it said before (null here).
 */

/** Larger versions than this aren't read for a line. */
const MAX_READ_BYTES = 1024 * 1024;

/** Whether an element has been on screen (or near it) yet: a ref for it, and the answer. */
export function useSeen(): [(element: Element | null) => void, boolean] {
  const [element, setElement] = useState<Element | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || !element) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    }, { rootMargin: "200px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, seen]);
  return [setElement, seen];
}

/**
 * The row's line, or null until it can say more than who changed it. `seen`: the row has been on
 * screen, so its versions may be read. What the cache holds already counts either way (a dev
 * gallery puts its versions there and has no storage).
 */
export function useChangeLine(row: ReviewRow, tree: TreeState, seen: boolean): string | null {
  const { workspace } = useActiveWorkspace();
  const storage = (useWorkspaceStorage()?.storage ?? null) as StorageClient;
  const source = useMemo(() => changeSource(row, tree), [row, tree]);
  const file = source?.file ?? null;
  const nodeId = file?.nodeId ?? "";
  const ask = Boolean(storage && source && seen);

  const versions = useQuery({ ...versionsQuery(storage, workspace.id, nodeId, file?.version ?? null), enabled: ask });
  const changes = useMemo(() => (file && versions.data ? pendingAgentChanges(versions.data, file.reviewed ?? null) : null), [file, versions.data]);
  const base = changes?.baseVersion ?? null;
  const latest = changes?.latestVersion ?? null;
  // A new artboard's name is in its newest version; any other new file needs no text at all. A
  // large file isn't read for a line: it keeps saying who changed it.
  const small = (versions.data ?? []).every((version) => (version.version !== base && version.version !== latest) || version.size <= MAX_READ_BYTES);
  const before = ask && small && base !== null;
  const after = ask && small && latest !== null && (base !== null || source?.subject === "artboard");
  const kind = file ? fileKind(file.name, file.node.mediaType) : "other";
  const asText = source?.read === "text";
  const asSheet = source?.read === "sheet";

  const baseText = useQuery({ ...fileTextQuery(storage, workspace.id, nodeId, base), enabled: before && asText });
  const latestText = useQuery({ ...fileTextQuery(storage, workspace.id, nodeId, latest), enabled: after && asText });
  const baseRows = useQuery({ ...sheetRowsQuery(storage, workspace.id, nodeId, base, kind), enabled: before && asSheet });
  const latestRows = useQuery({ ...sheetRowsQuery(storage, workspace.id, nodeId, latest, kind), enabled: after && asSheet });

  return useMemo(() => {
    if (row.kind === "design" && !source) {
      // Several artboards: how many, without reading each.
      const count = designArtboards(row, tree).length;
      return count > 1 ? `Changes on ${count} artboards` : null;
    }
    if (!source || !file || !changes) return null;
    const made = changes.baseVersion === null;
    let summary: ChangeSummary | null = null;
    if (made && source.subject !== "artboard") summary = { created: true, count: 0, where: null };
    else if (asText) {
      const newest = latestText.data?.text;
      const older = made ? null : baseText.data?.text;
      if (newest !== undefined && older !== undefined) {
        if (source.subject === "artboard") summary = artboardChange(older, newest);
        else if (source.subject === "text") summary = textChange(older, newest);
        else summary = pageChange(older, newest, source.subject === "page" ? pageStem(file.name) : null);
      }
    } else if (asSheet && latestRows.data && baseRows.data) {
      summary = sheetChange(baseRows.data, latestRows.data);
    }
    if (!summary) return null;
    // Where a new one is: a task's key, an artboard's name, any other file's folder.
    const place = source.subject === "task" ? row.taskKey : source.subject === "artboard" ? (summary.where ?? file.name.replace(/\.html?$/i, "")) : folderLabel(file.path) || null;
    return changeLine(source.subject, summary, place);
  }, [row, tree, source, file, changes, asText, asSheet, latestText.data, baseText.data, latestRows.data, baseRows.data]);
}
