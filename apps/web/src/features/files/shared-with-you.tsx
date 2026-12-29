import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { toast } from "@otterflo/ui/components/sonner";
import { TreeRow } from "@otterflo/ui/components/tree";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, UserMultipleIcon, ArrowUpRight01Icon, Remove01Icon } from "@otterflo/ui/lib/icons";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { childrenOf, getNode, type TreeNode } from "@/lib/tree/tree-state";
import { moveAmongRows, pressTreeRow } from "@/features/side-panel/panel-keys";
import { useOpenItem } from "@/shell/use-open-item";
import { displayName, fileRole } from "./display-name";
import { NodeIcon } from "./node-icon";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { sharedByText, sharedWithMeQuery, sharedWithText, type SharedWithMe, type SharePerson, useShareChanges, useSharedWithMeSync } from "./shares";
import { usePreviewTabs } from "./preview-tabs";
import { filesStore, useFilesState } from "./files-store";
import { useFileActions } from "./use-file-actions";

/*
 * Shared with you (contracts/person-shares.md, "In the web app"; the side panel's `shared` section in
 * contracts/side-panel.md): what others shared with the person from their Private, newest first,
 * each row with the sharer's avatar. Shown only when something is shared. A folder (a design is
 * one) opens like any folder, from the tree the session's token lists through its items.
 *
 * The side panel (features/side-panel/builtin-sections) registers it as its `shared` section: the
 * header, collapsing, moving and the new dot are the panel's; these are its rows and hooks.
 */

/** The items shared with the person, as last read. */
export function useSharedItems(): SharedWithMe[] {
  const { workspace } = useActiveWorkspace();
  return useQuery(sharedWithMeQuery(workspace.id)).data ?? [];
}

/**
 * Whether the section shows: only while something is shared with the person. Its one caller (the
 * side panel, whether or not the section is collapsed) also keeps the session's storage token and
 * tree in step with the shared items.
 */
export function useHasSharedItems(): boolean {
  const { workspace } = useActiveWorkspace();
  return (useSharedWithMeSync(workspace.id).data ?? []).length > 0;
}

/** When the newest item was shared, in milliseconds, for the section's new dot; null with none. */
export function newestSharedAt(items: readonly Pick<SharedWithMe, "sharedAt">[]): number | null {
  let newest: number | null = null;
  for (const item of items) {
    const at = Date.parse(item.sharedAt);
    if (Number.isFinite(at) && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

export function useNewestShared(): number | null {
  return newestSharedAt(useSharedItems());
}

/** The section's rows. */
export function SharedWithYouBody() {
  return <SharedWithYouRows items={useSharedItems()} />;
}

export function SharedWithYouRows({ items }: { items: readonly SharedWithMe[] }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const opener = useOpenItem();
  const actions = useFileActions();
  // A single click opens a file in the preview tab; a double click keeps it (./tabs.ts).
  const [previewTabs] = usePreviewTabs();
  const keep = (id: string) => filesStore(workspace.id).keepTab(id);
  // The open file's row is selected, as in the teamspaces' tree and Favorites.
  const { selectedId } = useFilesState(workspace.id);
  const changes = useShareChanges(workspace.id);
  // A design and a skill open as one item, in a tab (shell/open-item.ts).
  const openNode = (node: TreeNode) => actions.open(node.id, { preview: previewTabs });
  const isFolderRow = (node: TreeNode) => node.kind === "folder" && fileRole(node, state) !== "design" && fileRole(node, state) !== "skill";
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setExpanded((previous) => (previous.has(id) ? new Set([...previous].filter((one) => one !== id)) : new Set([...previous, id])));

  const childRows = (parent: TreeNode, depth: number): React.ReactNode =>
    childrenOf(state, parent.id).map((child) => (
      <div key={child.id} role="none">
        <TreeRow
          depth={depth}
          tabIndex={-1}
          data-node-id={child.id}
          selected={selectedId === child.id}
          icon={<ItemIcon nodeId={iconNodeId(child, fileRole(child, state))} fallback={<NodeIcon name={child.name} mediaType={child.mediaType} role={fileRole(child, state)} />} />}
          expanded={isFolderRow(child) ? expanded.has(child.id) : undefined}
          onToggle={() => toggle(child.id)}
          onClick={() => (isFolderRow(child) ? toggle(child.id) : openNode(child))}
          onDoubleClick={() => keep(child.id)}
        >
          {displayName(child, state)}
        </TreeRow>
        {expanded.has(child.id) ? childRows(child, depth + 1) : null}
      </div>
    ));

  return (
    // No box around it: its icons stand under those in the team folders' boxes.
    <div role="tree" aria-label="Shared with you" className="flex flex-col px-2 [--tree-start:7px]" onKeyDown={(event) => void (moveAmongRows(event) || pressTreeRow(event))}>
      {items.map((item, index) => {
        const node = getNode(state, item.nodeId);
        const role = node ? fileRole(node, state) : item.kind === "folder" ? "folder" : "file";
        const folder = item.kind === "folder" && role !== "design" && role !== "skill";
        return (
          <div key={item.shareId} role="none">
            <TreeRow
              // Tab reaches the first one, the arrow keys the rest.
              tabIndex={index === 0 ? 0 : -1}
              data-node-id={item.nodeId}
              selected={selectedId === item.nodeId}
              icon={<ItemIcon nodeId={item.nodeId} fallback={<NodeIcon name={item.as} mediaType={item.mediaType} role={role} />} />}
              expanded={folder ? expanded.has(item.nodeId) : undefined}
              onToggle={() => toggle(item.nodeId)}
              onClick={() => (folder ? toggle(item.nodeId) : node ? openNode(node) : opener.openNode(item.nodeId, { name: item.name }))}
              onDoubleClick={() => (folder ? undefined : keep(item.nodeId))}
              trailing={<SharerAvatar item={item} />}
              actions={
                // The ··· and its menu (portaled, but a React child here) don't open the row too.
                <span className="contents" onClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<RowButton label={`More for ${item.as}`} />} />
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => opener.openNode(item.nodeId, { name: item.name })}>
                        <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} />
                        Open
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => changes.remove.mutate(item.shareId, { onError: () => toast.error("Couldn't remove it. Try again.") })}
                      >
                        <HugeiconsIcon icon={Remove01Icon} strokeWidth={1.5} />
                        Remove from Shared with you
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span>
              }
            >
              {item.as}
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
