import type { ReactNode } from "react";
import { childrenOf, type TreeNode } from "@/lib/tree/tree-state";
import { currentPath, fileRole } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { useItems, useOpening, useTree } from "../../item-resolve";
import { itemsLabel, parentLabel, pathLabel, shortAgo } from "../record-facts";
import { RecordInset, RecordInsetRow, RecordPanel } from "../record-panel";
import { RecordRow } from "../record-row";

/*
 * A folder's row (Paper "Chat · Record cards library", 01 and 03): its icon, name and where it is,
 * how many things are in it. Open: the agent's note, its first few children from the tree (each a
 * link), Open folder.
 */

/** How many children the glance shows. */
const GLANCE_CHILDREN = 4;

export function FolderRecord({ node, rowId, note }: { node: TreeNode; rowId: string; note?: ReactNode }) {
  const items = useItems();
  const tree = useTree();
  const opening = useOpening();
  const go = opening({ kind: "node", node });
  const children = childrenOf(tree, node.id);
  const path = currentPath(node, tree);
  const shown = children.slice(0, GLANCE_CHILDREN);
  return (
    <RecordRow
      id={rowId}
      kind="folder"
      href={go.href}
      onGo={go.onOpen}
      icon={<NodeIcon name={node.name} role={fileRole(node, tree)} />}
      title={node.name}
      suffix={parentLabel(path)}
      trailing={{ text: itemsLabel(children.length) }}
      tooltip={[node.name, pathLabel(path), itemsLabel(children.length)].filter(Boolean).join(" · ")}
    >
      <RecordPanel note={note} primary={{ label: "Open folder", ...go }} meta={pathLabel(path)}>
        {shown.length ? (
          <RecordInset>
            {shown.map((child) => {
              const to = opening({ kind: "node", node: child });
              return (
                <RecordInsetRow
                  key={child.id}
                  mark={<NodeIcon name={child.name} mediaType={child.mediaType} role={fileRole(child, tree)} />}
                  name={child.name}
                  fact={shortAgo(child.updatedAt, items.now)}
                  href={to.href}
                  onOpen={to.onOpen}
                />
              );
            })}
            {children.length > shown.length ? <RecordInsetRow name={`${children.length - shown.length} more`} /> : null}
          </RecordInset>
        ) : null}
      </RecordPanel>
    </RecordRow>
  );
}
