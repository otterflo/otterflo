/*
 * The shared diff component (contracts/git-changes.md, "The shared DiffView (web)"): DiffView,
 * DiffFileTree, DiffStat and useDiffLayout, drawn the same in G1's panel, G2's Code tab and the pull
 * request page's Files tab, over @otterflo/diff's types.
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
export { DiffView, type DiffAnnotation, type DiffViewProps } from "./diff-view";
export { DiffFileTree, type DiffFileTreeProps } from "./diff-file-tree";
export { DiffStat } from "./diff-stat";
export { useDiffLayout, DIFF_LAYOUT_KEY, type DiffLayout } from "./use-diff-layout";
export { Segmented } from "./segmented";
