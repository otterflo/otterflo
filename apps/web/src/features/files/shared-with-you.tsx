import { useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { TreeRow } from "@otterflo/ui/components/tree";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, MoreHorizontalIcon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { childrenOf, getNode, type TreeNode } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { displayName, fileRole } from "./display-name";
import { NodeIcon } from "./node-icon";
import { sharedByText, sharedWithText, type SharedWithMe, type SharePerson, useShareChanges, useSharedWithMeSync } from "./shares";

/*
 * Shared with you (contracts/person-shares.md, "In the web app"; the side panel's `shared` section in
 * contracts/side-panel.md): what others shared with the person from their Private, newest first,
 * each row with the sharer's avatar. Shown only when something is shared. A folder (a design is
 * one) opens like any folder, from the tree the session's token lists through its items.
 *
 * Self-contained until the side panel's section framework lands (feat/side-panel-sections): it
 * draws its own header, and the framework can take `SharedWithYouRows` and its `useSharedItems`.
 */

/** The items shared with the person, kept in step with the tree. */
export function useSharedItems(): SharedWithMe[] {
  const { workspace } = useActiveWorkspace();
  return useSharedWithMeSync(workspace.id).data ?? [];
}

export function SharedWithYouSection() {
  const items = useSharedItems();
  const [open, setOpen] = useState(true);
  if (!items.length) return null;
  return (
    <section aria-label="Shared with you" className="flex flex-col px-2 pt-2">
      <button type="button" className="flex h-6 items-center px-1.5 text-xs text-muted-foreground hover:text-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
        Shared with you
      </button>
      {open ? <SharedWithYouRows items={items} /> : null}
    </section>
  );
}

export function SharedWithYouRows({ items }: { items: readonly SharedWithMe[] }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const opener = useOpenItem();
  const changes = useShareChanges(workspace.id);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setExpanded((previous) => (previous.has(id) ? new Set([...previous].filter((one) => one !== id)) : new Set([...previous, id])));

  const childRows = (parent: TreeNode, depth: number): React.ReactNode =>
    childrenOf(state, parent.id).map((child) => (
      <div key={child.id} role="none">
        <TreeRow
          depth={depth}
          data-node-id={child.id}
          icon={<NodeIcon name={child.name} mediaType={child.mediaType} role={fileRole(child, state)} />}
          expanded={child.kind === "folder" && fileRole(child, state) !== "design" ? expanded.has(child.id) : undefined}
          onToggle={() => toggle(child.id)}
          onClick={() => (child.kind === "folder" && fileRole(child, state) !== "design" ? toggle(child.id) : opener.openNode(child.id, { name: child.name }))}
        >
          <span className="min-w-0 flex-1 truncate">{displayName(child, state)}</span>
        </TreeRow>
        {expanded.has(child.id) ? childRows(child, depth + 1) : null}
      </div>
    ));

  return (
    <div role="tree" aria-label="Shared with you" className="flex flex-col">
      {items.map((item) => {
        const node = getNode(state, item.nodeId);
        const role = node ? fileRole(node, state) : item.kind === "folder" ? "folder" : "file";
        const folder = item.kind === "folder" && role !== "design";
        return (
          <div key={item.shareId} role="none">
            <TreeRow
              data-node-id={item.nodeId}
              icon={<NodeIcon name={item.as} mediaType={item.mediaType} role={role} />}
              expanded={folder ? expanded.has(item.nodeId) : undefined}
              onToggle={() => toggle(item.nodeId)}
              onClick={() => (folder ? toggle(item.nodeId) : opener.openNode(item.nodeId, { name: item.name }))}
              trailing={
                <span className="flex items-center gap-0.5">
                  <SharerAvatar item={item} />
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${item.as}`} className="hidden group-hover/tree-row:inline-flex" />}
                    >
                      <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => opener.openNode(item.nodeId, { name: item.name })}>Open</DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => changes.remove.mutate(item.shareId, { onError: () => toast.error("Couldn't remove it. Try again.") })}
                      >
                        Remove from Shared with you
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span>
              }
            >
              <span className="min-w-0 flex-1 truncate">{item.as}</span>
            </TreeRow>
            {folder && expanded.has(item.nodeId) && node ? childRows(node, 1) : null}
          </div>
        );
      })}
    </div>
  );
}

/** The sharer's avatar at a row's right: "Shared by Sam Taylor · can edit". */
function SharerAvatar({ item }: { item: SharedWithMe }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span aria-label={sharedByText(item)} />}>
        <Avatar size="2xs">
          {item.sharedBy.image ? <AvatarImage src={item.sharedBy.image} alt="" /> : null}
          <AvatarFallback>{initials(item.sharedBy.name)}</AvatarFallback>
        </Avatar>
      </TooltipTrigger>
      <TooltipContent>{sharedByText(item)}</TooltipContent>
    </Tooltip>
  );
}

/** Private's small people icon on a row its person shared: "Shared with Sam Taylor and 2 others". */
export function TreeShared({ people }: { people: readonly SharePerson[] }) {
  const text = sharedWithText(people);
  return (
    <Tooltip>
      <TooltipTrigger render={<span aria-label={text} className="inline-flex text-muted-foreground" />}>
        <HugeiconsIcon icon={UserMultipleIcon} strokeWidth={2} className="size-3" />
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}
