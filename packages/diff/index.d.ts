// Types for index.js (contracts/git-changes.md, "Shapes"). The product API builds DiffFiles with
// it; the web app draws them (features/diff).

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

/**
 * The hidden lines between hunks, and above the first and below the last ("Show N more lines"), in
 * the new side's line numbers. Below the last hunk the file's length isn't in the diff: `to` is
 * `Infinity` there, and there is no such gap when the last hunk reaches the file's end (fewer than
 * 3 lines of context after its last change). Added, deleted and binary files have none.
 */
export function gaps(file: DiffFile): Array<{ side: "RIGHT"; from: number; to: number; afterHunk: number | null }>;

/** A file without its hunks: lists, G1's summary, events. */
export function summarize(file: DiffFile): DiffFileSummary;

/** Files, additions and deletions of a list, the files left out of it (`moreFiles`) included. */
export function statsOf(files: readonly Pick<DiffFile, "additions" | "deletions">[], more?: { count: number; additions: number; deletions: number } | null): DiffStats;

/** A path as git writes it in a header: plain, or quoted with C escapes. */
export function unquotePath(text: string): string;

/** A glob of `generatedGlobs` as a regular expression over a repo-relative path. */
export function globToRegExp(glob: string): RegExp;

/** generated-files.json: the lists `classify` reads, and the caps on what a turn's report sends. */
export const generatedFiles: {
  lockFiles: string[];
  generatedGlobs: string[];
  minifiedLineChars: number;
  caps: {
    /** One file's patch over this many bytes: counts only, `omitted: "too_large"`. */
    filePatchBytes: number;
    /** One file's patch over this many changed lines: counts only, `omitted: "too_large"`. */
    fileChangedLines: number;
    /** All patches of one repo together: the rest `omitted: "total_cap"`, smallest kept first. */
    totalPatchBytes: number;
    /** Files listed; the rest are `moreFiles`. */
    files: number;
    /** Commits listed; `commitCount` says how many. */
    commits: number;
  };
};
