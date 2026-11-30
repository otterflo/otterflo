import { createContext, useContext } from "react";
import type { TreeNode } from "@/lib/tree/tree-state";

/** What node views and menus need to know about the page they're in. */
export interface PageContextValue {
  /** The file. */
  node: TreeNode;
  /** Its path in the tree, such as `/Marketing/launch-plan.md`, for relative links and images. */
  filePath: string;
  editable: boolean;
  /** Shows the raw Markdown (the "Markdown" switch). */
  openSource: () => void;
}

export const PageContext = createContext<PageContextValue | null>(null);

export function usePage(): PageContextValue {
  const value = useContext(PageContext);
  if (!value) throw new Error("usePage needs a PageContext");
  return value;
}
