import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import type { Change } from "@/features/changes/change";
import { changeEntries, type EntryBy } from "@/features/changes/change-entries";
import { joinPages } from "@/features/changes/history-answer";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { descendantIds } from "@/lib/tree/tree-state";
import { isBrandKit } from "../designs/brand-kits";
import { lastDesignChange } from "../preview/preview-model";
import { designHistoryKey, designHistoryQuery } from "./api";
import { changedFiles, changeTitle, designFolders, type ChangedFile, type KnownArtboards } from "./design-changes";

/** One change to a design: everything somebody did to its files in one go. */
export interface DesignChange {
  /** Stays while the change goes on. */
  key: string;
  at: string;
  by: EntryBy;
  /** What it is called before its files are read (./use-change-words.ts has the better one). */
  title: string;
  files: ChangedFile[];
  /** What Undo takes. Empty for the design's first change: undoing that is deleting the design. */
  undo: Change[];
}

export interface DesignHistory {
  /** The newest first. Null until they are known. */
  changes: DesignChange[] | null;
  failed: boolean;
  retry: () => void;
  /** Reads what came before. Null when that is all. */
  more: (() => void) | null;
  readingMore: boolean;
}

/** The answer has a change a moment after the file is saved. */
const SETTLE_MS = 1_500;
/** Pages with nothing for this design that are read past by themselves. */
const EMPTY_PAGES = 4;

/** What changed in a design, while `open`. It is read again soon after a file of it changes. */
export function useDesignHistory(designId: string, known: KnownArtboards, open: boolean): DesignHistory {
  const { workspace, me } = useActiveWorkspace();
  const tree = useTreeState();
  const queryClient = useQueryClient();
  const folders = designFolders(tree, designId);
  const query = useInfiniteQuery({ ...designHistoryQuery(workspace.id, designId, folders), enabled: open && tree.loaded });
  const { data, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, refetch } = query;

  const changes = useMemo(() => {
    if (!data) return null;
    // The pages are in the order they were read in: the newest changes first.
    return changeEntries(joinPages(data.pages), { tree, me: me.user.id })
      .flatMap(({ entries }) => entries)
      .flatMap((entry): DesignChange[] => {
        if (entry.kind !== "files") return [];
        const files = changedFiles(entry, known);
        const isNew = entry.things.some(({ nodeId, happened }) => nodeId === designId && happened === "made");
        return [{ key: entry.key, at: entry.at, by: entry.by, title: changeTitle(files, { isNew, what: isBrandKit(tree, designId) ? "brand kit" : "design" }), files, undo: isNew ? [] : entry.undo }];
      });
  }, [data, tree, me.user.id, known, designId]);

  // What was read can hold nothing for this design and still not be all.
  const pages = data?.pages.length ?? 0;
  const goesOn = open && changes?.length === 0 && hasNextPage && !isFetchingNextPage && !isFetchNextPageError && pages <= EMPTY_PAGES;
  useEffect(() => {
    if (goesOn) void fetchNextPage();
  }, [goesOn, pages, fetchNextPage]);

  const stamp = `${lastDesignChange(tree, designId)?.at}:${descendantIds(tree, designId).length}`;
  const read = useRef(stamp);
  useEffect(() => {
    if (!open) {
      read.current = stamp;
      return;
    }
    if (read.current === stamp) return;
    const timer = setTimeout(() => {
      read.current = stamp;
      void queryClient.invalidateQueries({ queryKey: designHistoryKey(workspace.id, designId) });
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [open, stamp, queryClient, workspace.id, designId]);

  const failed = query.isError && !data;
  return useMemo(
    () => ({
      changes,
      failed,
      retry: () => void refetch(),
      // A place in the history that the server doesn't know anymore is found by reading from the start.
      more: hasNextPage ? () => void (isFetchNextPageError ? refetch() : fetchNextPage()) : null,
      readingMore: isFetchingNextPage,
    }),
    [changes, failed, hasNextPage, isFetchNextPageError, isFetchingNextPage, refetch, fetchNextPage],
  );
}
