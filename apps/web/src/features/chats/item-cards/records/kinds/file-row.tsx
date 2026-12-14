import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import type { StorageClient } from "@/lib/storage/client";
import type { TreeNode } from "@/lib/tree/tree-state";
import { currentPath, fileRole } from "@/features/files/display-name";
import { fileTextQuery } from "@/features/files/content";
import { pageLines, previewKind } from "@/features/files/home/previews";
import { NodeIcon } from "@/features/files/node-icon";
import { useItems, useOpening, useTree } from "../../item-resolve";
import { NodeImage, useRecordStorage } from "../pictures";
import { changedLabel, parentLabel } from "../record-facts";
import { RecordInset, RecordPanel } from "../record-panel";
import { RecordPerson, RecordRow, RecordThumb } from "../record-row";

/*
 * A file's row (Paper "Chat · Record cards library", 01 and 03): its icon, name and folder, who
 * changed it last (an image: itself, small) and when. Open: the agent's note, then a page's first
 * lines or an image large, Open file. Files the app shows only by their icon show the note alone.
 */

/** How many of a page's lines the glance shows. */
const GLANCE_LINES = 4;

const count = (n: number) => n.toLocaleString("en-US");

export function FileRecord({ node, rowId, note }: { node: TreeNode; rowId: string; note?: ReactNode }) {
  const items = useItems();
  const tree = useTree();
  const opening = useOpening();
  const go = opening({ kind: "node", node });
  const glance = previewKind({ name: node.name, mediaType: node.mediaType ?? null, kind: "file" }, node.size ?? null);
  const folder = parentLabel(currentPath(node, tree));
  const edited = changedLabel("Edited", node.updatedAt, items.now);
  const by = node.updatedBy ? { type: "user" as const, id: node.updatedBy.userId, name: node.updatedBy.name } : null;
  return (
    <RecordRow
      id={rowId}
      kind="file"
      href={go.href}
      onGo={go.onOpen}
      icon={<NodeIcon name={node.name} mediaType={node.mediaType} role={fileRole(node, tree)} />}
      title={node.name}
      suffix={folder}
      lane={
        glance === "image" ? (
          <RecordThumb>
            <NodeImage node={node} workspaceId={items.workspaceId} />
          </RecordThumb>
        ) : (
          <RecordPerson person={by} />
        )
      }
      trailing={edited ? { text: edited } : null}
      tooltip={[node.name, folder, edited, node.updatedBy?.name].filter(Boolean).join(" · ")}
    >
      {glance === "page" ? (
        <PageGlance node={node} note={note} go={go} />
      ) : (
        <RecordPanel note={note} primary={{ label: "Open file", ...go }} meta={folder}>
          {glance === "image" ? (
            <div className="flex h-[180px] items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
              <NodeImage node={node} workspaceId={items.workspaceId} />
            </div>
          ) : null}
        </RecordPanel>
      )}
    </RecordRow>
  );
}

/** A page's first lines in an inset box, and how many words it has. */
function PageGlance({ node, note, go }: { node: TreeNode; note?: ReactNode; go: { href: string; onOpen: () => void } }) {
  const items = useItems();
  const storage = useRecordStorage();
  const text = useQuery({ ...fileTextQuery(storage as StorageClient, items.workspaceId, node.id, node.version ?? null), enabled: Boolean(storage), retry: false });
  const lines = text.data ? pageLines(text.data.text, GLANCE_LINES) : null;
  const words = text.data ? text.data.text.split(/\s+/).filter(Boolean).length : null;
  return (
    <RecordPanel note={note} primary={{ label: "Open file", ...go }} meta={words !== null ? `${count(words)} ${words === 1 ? "word" : "words"}` : null}>
      {lines?.length ? (
        <RecordInset>
          <div className="flex flex-col gap-1 px-3.5 py-3">
          {lines.map((line, index) => (
            <p key={index} className={cn("line-clamp-2", line.kind === "heading" ? "text-sm leading-5 font-medium text-foreground" : "text-[13px] leading-5 text-muted-foreground")}>
              {line.text}
            </p>
          ))}
          </div>
        </RecordInset>
      ) : null}
    </RecordPanel>
  );
}
