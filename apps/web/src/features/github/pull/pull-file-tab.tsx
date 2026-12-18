import { useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileTab } from "@otterflo/ui/components/file-tabs";
import { GitPullRequestIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { parsePullTab } from "@/features/files/page-tabs";
import { mountsQuery } from "../api";

/** A tab's words: "acme/api #318", or "#318" until the repo is known. */
export function pullTabLabel(repo: string | null | undefined, number: number | null | undefined): string {
  const hash = `#${number ?? ""}`;
  return repo ? `${repo} ${hash}` : hash;
}

/** A `pull:` tab in the editor's tab bar (features/files/page-tabs.ts): "acme/api #318", the repo read from the workspace's mounts. */
export function PullFileTab({
  id,
  active,
  preview = false,
  onKeep,
  onSelect,
  onClose,
}: {
  id: string;
  active: boolean;
  /** The preview tab (italic, the next single click in a tree replaces it). */
  preview?: boolean;
  /** Double-click: the tab sticks. */
  onKeep?: () => void;
  onSelect: () => void;
  onClose: () => void;
}) {
  const pull = parsePullTab(id);
  const workspaceId = useContext(ActiveWorkspaceContext)?.workspace.id ?? "";
  const mounts = useQuery({ ...mountsQuery(workspaceId), enabled: Boolean(workspaceId && pull) });
  const repo = mounts.data?.find((mount) => mount.id === pull?.mountId)?.repo ?? null;
  const label = pullTabLabel(repo, pull?.number);
  return (
    <FileTab
      active={active}
      preview={preview}
      onDoubleClick={onKeep}
      icon={<HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />}
      label={label}
      onSelect={onSelect}
      onClose={onClose}
      closeLabel={`Close ${label}`}
    />
  );
}
