/*
 * The shared diff component (contracts/git-changes.md, "The shared DiffView (web)"): DiffView,
 * DiffFileTree, DiffStat and useDiffLayout, drawn the same in G1's panel, G2's Code tab and the pull
 * request page's Files tab, over @otterflo/diff's types.
 */
// stream D fills this in (specs/git-changes.md)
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
