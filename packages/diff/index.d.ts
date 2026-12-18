// Types for index.js (contracts/git-changes.md, "Shapes"). The product API builds DiffFiles with
// it; the web app draws them (features/diff). Stream D fills in the functions.

export type DiffFileStatus = "added" | "modified" | "deleted" | "renamed" | "copied";
export type DiffOmitted = "binary" | "lock" | "generated" | "too_large" | "total_cap" | "not_kept";

export interface DiffFile {
  /** The path after the change (for a deleted file, its path before). */
  path: string;
  /** Renamed or copied: where it was. */
  oldPath: string | null;
  status: DiffFileStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  /** A lock or generated file: shown collapsed. */
  generated: boolean;
  /** Why `hunks` is empty though the file changed. */
  omitted: DiffOmitted | null;
  /** Blob ids, from git's index line; null when not known (GitHub's compare). */
  oldSha: string | null;
  newSha: string | null;
  mode: { old: string | null; new: string | null } | null;
  hunks: DiffHunk[];
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** The text after the second "@@": "async function limit(req, res, next) {". */
  section: string | null;
  lines: DiffLine[];
}

export interface DiffLine {
  kind: "context" | "add" | "del";
  /** Null for an added line. */
  oldLine: number | null;
  /** Null for a deleted line. */
  newLine: number | null;
  /** Without the leading " ", "+" or "-". */
  text: string;
  /** "\ No newline at end of file" follows it. */
  noNewline: boolean;
}

/** A file without its hunks: lists, G1's summary, events. */
export type DiffFileSummary = Pick<DiffFile, "path" | "oldPath" | "status" | "additions" | "deletions" | "binary" | "generated">;

/** Where a comment sits: GitHub's own model, so the pull request page sends it as it is. */
export interface DiffAnchor {
  path: string;
  /** LEFT: the old line numbers; RIGHT: the new. */
  side: "LEFT" | "RIGHT";
  line: number;
  /** A range: from `startLine` on `startSide` to `line` on `side`. */
  startSide?: "LEFT" | "RIGHT";
  startLine?: number;
}

/** A person's viewed mark on one file at one blob. `stale`: viewed, then the file changed. */
export interface FileViewed {
  viewed: boolean;
  stale: boolean;
}

export interface DiffStats {
  files: number;
  additions: number;
  deletions: number;
}

/**
 * Git's text for one or more files (from each `diff --git` line), or GitHub's hunk-only `patch`
 * for one file, with its path and status given in `file`.
 */
export function parsePatch(text: string, file?: { path: string; oldPath?: string | null; status?: DiffFileStatus }): DiffFile[];

/**
 * Whether a file shows collapsed, by generated-files.json: a lock file (`lockFiles`), a generated
 * one (`generatedGlobs`), or minified (`addedChars` ÷ added lines over `minifiedLineChars`).
 */
export function classify(path: string, stats: { additions: number; deletions: number; addedChars?: number }): { generated: boolean; omitted: "lock" | "generated" | null };

/** The hidden lines between hunks, and above the first and below the last ("Show N more lines"). */
export function gaps(file: DiffFile): Array<{ side: "RIGHT"; from: number; to: number; afterHunk: number | null }>;
