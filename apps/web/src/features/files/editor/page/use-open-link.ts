import { useRef, useState } from "react";
import { itemFromHref } from "@/features/chats/item-cards/item-links";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { useFileActions } from "../../use-file-actions";
import { resolvePath } from "./paths";

/**
 * Opens a link in a page. A site opens in a new tab. A file, a task or another item of the workspace
 * is a smart link (./smart-link-plugin.ts), which a plain click opens; one still showing as it was
 * written opens from here, where it opens from the page (shell/open-item.ts: in Files a tab, a folder
 * in the tree, a task's page, a chat beside). The function stays the same, for an editor to keep.
 */
export function useOpenLink(filePath: string): (href: string) => void {
  const tree = useTreeState();
  const { workspace } = useActiveWorkspace();
  const actions = useFileActions();
  const opener = useOpenItem();
  const latest = useRef({ filePath, tree, actions, opener, slug: workspace.slug });
  latest.current = { filePath, tree, actions, opener, slug: workspace.slug };
  const [open] = useState(() => (href: string) => {
    const { filePath: from, tree: state, actions: files, opener: items, slug } = latest.current;
    const path = resolvePath(from, href);
    if (path !== null) {
      const target = nodeAtPath(state, path);
      if (target) files.open(target.id);
      return;
    }
    const item = itemFromHref(href, { origin: globalThis.location?.origin ?? "", slug });
    if (item) items.openRef(item);
    else if (/^(?:https?:|mailto:)/i.test(href)) window.open(href, "_blank", "noopener,noreferrer");
  });
  return open;
}
