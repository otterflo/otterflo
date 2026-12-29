import { useEffect, useRef } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type { DiffFile } from "@otterflo/diff";
import { fileQuery } from "../api";
import { changesApi } from "./api";
import type { ChangeSet, ChangesQuery, Conversation } from "./types";

/*
 * What every page with an agent's code needs (features/code): the lines a diff left out, a file whole,
 * and the "seen" mark after two seconds on screen.
 */

/**
 * "Show N more lines": the new side's lines at the compared head, read from the repo (only once
 * GitHub has the head; a sandbox's turn has nothing to read them from).
 */
export function contextLoader(queryClient: QueryClient, workspaceId: string, set: Pick<ChangeSet, "mountId" | "head" | "pushed">) {
  if (!set.pushed) return undefined;
  return async (file: DiffFile, _side: "LEFT" | "RIGHT", from: number, to: number): Promise<string[]> => {
    const read = await queryClient.fetchQuery({ ...fileQuery(workspaceId, set.mountId, set.head.sha, file.path), staleTime: 5 * 60_000 });
    if (read.text === null) return [];
    const lines = read.text.split("\n");
    if (lines.at(-1) === "") lines.pop();
    return lines.slice(from - 1, to);
  };
}

/** "Show diff" on a collapsed file: the same scope, that one file whole (only once GitHub has it). */
export function fileLoader(conversation: Conversation, set: Pick<ChangeSet, "mountId" | "pushed">, query: Exclude<ChangesQuery, { scope: "turns" } | { scope: "commits"; sha?: undefined }>) {
  if (!set.pushed) return undefined;
  return async (file: DiffFile): Promise<DiffFile> => {
    const whole = await changesApi.changeSet(conversation, set.mountId, { ...query, path: file.path });
    return whole.files.find((each) => each.path === file.path) ?? whole.files[0] ?? file;
  };
}

/** Tells the API the person saw the branch at `sha`, once a diff of it has been on screen for 2 seconds. */
export function useSeenAfter(mountId: string, branch: string | null | undefined, sha: string | null | undefined, enabled = true): void {
  const sent = useRef(new Set<string>());
  useEffect(() => {
    if (!enabled || !branch || !sha) return;
    const key = `${mountId}:${branch}:${sha}`;
    if (sent.current.has(key)) return;
    const timer = setTimeout(() => {
      sent.current.add(key);
      void changesApi.seen(mountId, { branch, sha }).catch(() => sent.current.delete(key));
    }, 2_000);
    return () => clearTimeout(timer);
  }, [mountId, branch, sha, enabled]);
}
