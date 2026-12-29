import { useStoredState } from "@/lib/local-storage";

/** Unified or Split (contracts/git-changes.md, "The shared DiffView"). */
export type DiffLayout = "unified" | "split";

/** Where the choice is kept, per device. */
export const DIFF_LAYOUT_KEY = "otterflo.diff.layout";

const isLayout = (value: unknown): value is DiffLayout => value === "unified" || value === "split";

/** Unified or Split, kept on this device for every diff in the app. */
export function useDiffLayout(): [DiffLayout, (layout: DiffLayout) => void] {
  const [layout, setLayout] = useStoredState<DiffLayout>(DIFF_LAYOUT_KEY, "unified", isLayout);
  return [layout, (next) => setLayout(next)];
}
