import { byOf } from "@/features/changes/change-entries";
import { wordsOfChange, type Pictured } from "@/features/changes/picture-of";
import type { ThingChange } from "@/features/changes/thing-history";
import type { Version } from "@/lib/storage/types";
import { momentTitle } from "@/lib/time";
import type { TreeNode } from "@/lib/tree/tree-state";
import { fileKind, type FileKind } from "../../file-kinds";
import { groupVersions } from "../../history";

/** One change of a file: what a person did in one go, or an agent in one run. */
export interface FileChange extends ThingChange {
  /** For Undo, and for its picture. */
  change: Pictured;
  /** The file as the change left it. */
  newest: Version;
  /** The file as it was before. Null when it was made here. */
  before: Version | null;
  /** The file is still as this change left it. */
  isNewest: boolean;
}

/** A file's changes, the newest first, from its versions. `path` is where the file is now. */
export function fileChanges(versions: readonly Version[], { nodeId, path, me, now }: { nodeId: string; path: string; me: string; now: Date }): FileChange[] {
  const byNumber = new Map(versions.map((version) => [version.version, version]));
  return groupVersions(versions).map((saves, index) => {
    const newest = saves[0]!;
    const oldest = saves[saves.length - 1]!;
    const isMade = oldest.version === 1;
    const { userId, name, agent } = newest.createdBy;
    const change: Pictured = {
      nodeId,
      path,
      kind: isMade ? "made" : "changed",
      from: isMade ? null : oldest.version - 1,
      to: newest.version,
      mediaType: newest.mediaType,
    };
    return {
      // Its first save stays the first however long the change goes on.
      key: String(oldest.version),
      at: newest.createdAt,
      by: byOf({ userId, name }, agent ?? null, null, me),
      title: newest.restoredFrom ? wentBack(byNumber.get(newest.restoredFrom), now) : (wordsOfChange(change, { before: null, after: null }) ?? "Changed"),
      change,
      newest,
      before: isMade ? null : (byNumber.get(oldest.version - 1) ?? null),
      isNewest: index === 0,
    };
  });
}

/** What was there before a change, beside what is there now: for someone whose Undo met newer words. */
export interface SinceThen extends FileChange {
  sinceThen: true;
}

export const sinceThen = (change: FileChange, now: FileChange): SinceThen => ({
  ...change,
  title: "Before this change, and now",
  change: { ...change.change, kind: "changed", to: now.newest.version },
  newest: { ...now.newest, createdBy: change.newest.createdBy },
  sinceThen: true,
});

function wentBack(to: Version | undefined, now: Date): string {
  return to ? `Went back to ${momentTitle(to.createdAt, now).replace(/^Today, /, "")}` : "Went back to an earlier version";
}

/** A version can be another kind of file than the newest: what was a page of HTML once never opens as the PDF it is now. */
export const kindOf = (node: Pick<TreeNode, "name">, version: Pick<Version, "mediaType">): FileKind => fileKind(node.name, version.mediaType);

/** The change a version belongs to. */
export const changeWith = <Change extends Pick<FileChange, "key" | "newest">>(changes: readonly Change[] | null, version: number | null): Change | null =>
  version === null ? null : (changes?.find(({ key, newest }) => Number(key) <= version && version <= newest.version) ?? null);
