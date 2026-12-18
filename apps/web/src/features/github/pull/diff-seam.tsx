/*
 * The pull request page draws its diffs through this file, which is stream D's shared DiffView now
 * (contracts/git-changes.md, "The shared DiffView (web)").
 */
export { DiffView, DiffFileTree, DiffStat, useDiffLayout } from "@/features/diff";
export type { DiffAnnotation, DiffViewProps } from "@/features/diff";
