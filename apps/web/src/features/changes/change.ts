import { markerTitle } from "@/features/files/item-titles";

/*
 * One change to a file, in the words everything here shares: a run's file, a line of History and a
 * version in a list all give one, and Undo takes it out again.
 */

export interface Place {
  parentId: string;
  name: string;
  /** Its whole path, when the caller knows it. Only to show it: Undo goes by the two above. */
  path?: string;
}

export interface Change {
  nodeId: string;
  path: string;
  kind: "made" | "changed" | "moved" | "deleted";
  /** The version before it. Null (or 0, as a run's files say it): it was made here. */
  from: number | null;
  /**
   * The version after it. Null when nobody knows it, as in a chat's line that only says what was
   * there before: then it is the first one an agent saved after `from`.
   */
  to: number | null;
  /** Moved or renamed: the old place. */
  before?: Place;
  /** Moved or renamed: the new place, when the caller knows it. Tells a later move by someone else apart. */
  after?: Place;
}

/** One file a run changed, as the run's answer lists it. A `baseVersion` of 0 says that the run made it. */
export const changeOfRunFile = ({ nodeId, path, baseVersion, version }: { nodeId: string; path: string; baseVersion: number; version: number }): Change =>
  baseVersion > 0 ? { nodeId, path, kind: "changed", from: baseVersion, to: version } : { nodeId, path, kind: "made", from: null, to: version };

/** The workspace's own Guide isn't a file, but it has versions, so Undo works on it as on a page. */
export const GUIDE = "workspace-guide";

/** What was changed in the workspace's Guide right after version `from`. */
export const guideChange = (from: number): Change => ({ nodeId: GUIDE, path: "Guide.md", kind: "changed", from, to: null });

export const isMade = (change: Change) => change.kind === "made" || (change.kind === "changed" && !change.from);

const ARTBOARD = /\/([^/]+)\/artboards\/([^/]+)\.html?$/i;

/** An artboard's file: one of a design's pages, with a line for each layer. */
export const isArtboardPath = (path: string) => ARTBOARD.test(path);

const DRAWN = /^(.+)\/(?:index\.html|preview\.png)$/i;

/**
 * A design's index.html and preview.png, which Otterflo draws from the rest of the design whenever
 * that changes. Nobody made them, so nobody undoes them. `paths` are the files around it.
 */
export function isDrawn(path: string, paths: readonly string[]): boolean {
  const design = DRAWN.exec(path)?.[1]?.toLowerCase();
  return design !== undefined && paths.some((other) => other.toLowerCase() === `${design}/design.json` || other.toLowerCase().startsWith(`${design}/artboards/`));
}

/** A file that makes the folder it is in one thing: a design or a skill. Never a team folder. */
const MARKS_ITS_FOLDER = /^(\/[^/]+\/.*[^/])\/(?:design\.json|skill\.md|artboards\/[^/]+\.html?)$/i;

/** The design or the skill all of these files are in, by its name: people see that as one thing, not as files. Null when they aren't in one. */
export function oneThingAt(paths: readonly string[]): string | null {
  const holdsAll = (folder: string) => paths.every((path) => path.toLowerCase().startsWith(`${folder.toLowerCase()}/`));
  const folder = paths.flatMap((path) => MARKS_ITS_FOLDER.exec(path)?.[1] ?? []).find(holdsAll);
  return folder ? folder.slice(folder.lastIndexOf("/") + 1).replace(/\.design$/i, "") : null;
}

/** What a person calls the file at this path: a SKILL.md by its skill, an artboard with its design, anything else by its name. */
export function calledAt(path: string): string {
  const [, design, artboard] = ARTBOARD.exec(path) ?? [];
  if (design && artboard) {
    // Its file has its name with dashes: "Instagram post" is in instagram-post.html.
    const words = artboard.replaceAll("-", " ");
    return `${words.charAt(0).toUpperCase()}${words.slice(1)} of ${design.replace(/\.design$/i, "")}`;
  }
  const name = path.split("/").filter(Boolean).pop();
  return name ? (markerTitle({ name, path }) ?? name) : "this file";
}
