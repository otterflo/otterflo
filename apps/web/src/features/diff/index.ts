/*
 * What changed in files, drawn the same everywhere: `FileDiff` for one file, in a page that scrolls;
 * `DiffView` for all of them, one after the other; `DiffFileTree` for their names beside it. `PlainLines`
 * is a file that isn't compared with anything, with the same lines.
 */
export type {
  DiffAnchor,
  DiffFile,
  DiffFileStatus,
  DiffFileSummary,
  DiffHunk,
  DiffLine,
  DiffOmitted,
  DiffStats,
  FileViewed,
} from "@otterflo/diff";
export { FileDiff, type FileDiffProps, type LoadContext } from "./file-diff";
export { DiffView, type DiffViewProps } from "./diff-view";
export { PlainLines, type DiffAnnotation } from "./rows";
export { DiffFileTree, type DiffFileTreeProps } from "./diff-file-tree";
export { DiffStat } from "./diff-stat";
export { useDiffLayout, DIFF_LAYOUT_KEY, type DiffLayout } from "./use-diff-layout";
