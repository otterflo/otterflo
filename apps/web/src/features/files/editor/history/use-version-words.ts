import { hashKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { ifReadable } from "@/features/changes/if-readable";
import { isMade } from "@/features/changes/change";
import { lookOf } from "@/features/changes/picture-of";
import { isWanted, turns, useWanted } from "@/features/changes/use-change-picture";
import type { LineWords } from "@/features/changes/thing-history";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { fileTextQuery } from "../../content";
import { isTaskFilePath } from "../../display-name";
import type { FileChange } from "./versions";
import { versionWords } from "./version-words";

/** A bigger text isn't read twice for a few words. */
const MOST_BYTES = 1024 * 1024;

/** The people and agents a task's file names, by the names it has for them (`user:<id>`). Null for any other file. */
export function useNameOf(path: string): ((ref: string) => string | null) | null {
  const isTask = isTaskFilePath(path);
  const read = useNames();
  const { data } = useQuery({ ...read, enabled: isTask });
  return useMemo(() => (isTask ? (ref: string) => data?.get(ref) ?? null : null), [isTask, data]);
}

/** Everyone's name, from what the app has already. */
function useNames() {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const queryClient = useQueryClient();
  return {
    queryKey: ["changes", workspace.id, "names"] as const,
    queryFn: async () => {
      // With what draws the small pictures: nothing of it is there when the app starts.
      const { changeReader } = await import("@/features/changes/change-reader");
      return changeReader({ storage: session!.storage, tree: session!.tree, workspaceId: workspace.id, queryClient }).names();
    },
    staleTime: 60_000,
    structuralSharing: false,
  };
}

const NONE: readonly LineWords[] = [];

/**
 * What a change to a file is called, the words of it, and what it put there. The two versions are read
 * once its line is near the screen: `ref` goes on that. `isShown`: it is on the page already.
 */
export function useVersionWords(change: FileChange, isShown = false): { ref: (element: Element | null) => void; title: string; words: readonly LineWords[]; came: string } {
  const { workspace } = useActiveWorkspace();
  const storage = useWorkspaceStorage()?.storage ?? null;
  const queryClient = useQueryClient();
  const names = useNames();
  const { newest, before, change: pictured } = change;
  const look = lookOf(pictured);
  const isRead = !isMade(pictured) && look !== null && look !== "image" && before !== null && Math.max(before.size, newest.size) <= MOST_BYTES;

  const queryKey = ["changes", workspace.id, "version", newest.nodeId, before?.version ?? null, newest.version, look] as const;
  const hash = hashKey(queryKey);
  const [ref, wasNear] = useWanted(hash);
  const { data } = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      turns.run(
        async () => {
          const textAt = (version: number) => ifReadable(queryClient.fetchQuery(fileTextQuery(storage!, workspace.id, newest.nodeId, version)).then(({ text }) => text));
          const [was, is, known] = await Promise.all([textAt(before!.version), textAt(newest.version), look === "task" ? queryClient.fetchQuery(names) : null]);
          return versionWords(pictured, { before: was, after: is }, (who) => known?.get(who) ?? null);
        },
        { signal, isWanted: () => isShown || isWanted(hash) },
      ),
    enabled: storage !== null && isRead && (wasNear || isShown),
    staleTime: Infinity,
    retry: false,
  });
  // One that was put back is called that.
  return { ref, title: (newest.restoredFrom ? null : data?.title) ?? change.title, words: data?.words ?? NONE, came: data?.came ?? "" };
}
