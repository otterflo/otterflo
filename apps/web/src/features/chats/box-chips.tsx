import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { MessageAboutKind } from "@/lib/api/types";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { fileRole, isDesignNode } from "@/features/files/display-name";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { itemTitleOf } from "@/features/files/item-titles";
import { NodeIcon } from "@/features/files/node-icon";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import type { BoxAbout } from "./box-about";
import type { PickedFile } from "./drafts";
import { type ChatUpload, sizeLabel } from "./uploads";

/*
 * What stands above the words in the message box, as chips with a ×: what the message is about, then
 * the files that ride along, from the workspace and from outside.
 */

const CHIP = "relative flex h-[26px] max-w-full min-w-0 items-center gap-1.5 rounded-sm bg-chip px-2 text-[12px] leading-4 font-medium text-foreground";

/** A chip's ×: 20px to see and as high as the chip to hit, wider for a finger. */
function Remove({ name, onRemove }: { name: string; onRemove: () => void }) {
  const label = `Remove ${name}`;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onRemove}
      className="relative -mr-1 -ml-0.5 flex size-5 shrink-0 items-center justify-center rounded-[5px] text-muted-foreground outline-none after:absolute after:inset-x-0 after:-inset-y-[3px] hover:bg-secondary-hover hover:text-foreground focus-visible:bg-secondary-hover focus-visible:text-foreground pointer-coarse:w-8"
    >
      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} aria-hidden className="size-2.5" />
    </button>
  );
}

/** A file or a folder of the workspace, by its own icon or its type's. */
function NodeMark({ id, name }: { id: string; name: string }) {
  const tree = useTreeState();
  const node = getNode(tree, id);
  const role = node ? fileRole(node, tree) : "file";
  return (
    <ItemIcon
      nodeId={node ? iconNodeId(node, role) : id}
      size="xs"
      fallback={<NodeIcon nodeId={node?.id} name={node?.name ?? name} mediaType={node?.mediaType} role={role} className="size-3.5 shrink-0" />}
    />
  );
}

/** What stands for a thing that is neither a file nor a folder, by its kind. */
const KIND_ICONS: Readonly<Record<Exclude<MessageAboutKind, "node">, ColorIconName>> = {
  task: "tasks",
  project: "project",
  routine: "routines",
  account: "plugins",
  database: "database",
  table: "sheets",
  repo: "repo",
  pull: "code",
  branch: "code",
  chat: "chats",
  approval: "inbox",
  guide: ROLE_DRAWINGS.memory,
};

/**
 * The icon of what the message is about: the page's, or the thing's own. A line or a row pointed at has
 * its own words on the chip and goes without; a part of a design is a picture still, and keeps it.
 */
function useAboutIcon(about: BoxAbout, workspaceId: string): ReactNode {
  const tree = useTreeState();
  const teams = useQuery({ ...teamsQuery(workspaceId), staleTime: 60_000 }).data;
  if (about.icon !== undefined) return about.icon;
  if (about.parts?.length && !(about.kind === "node" && isDesignNode(getNode(tree, about.id), tree))) return null;
  if (about.kind !== "node") return <ColorIcon name={KIND_ICONS[about.kind]} size={14} className="shrink-0" />;
  const team = teams?.find(({ rootId }) => rootId === about.id);
  return team ? <TeamFolderSquare team={team} size={14} className="shrink-0" /> : <NodeMark id={about.id} name={about.label} />;
}

/**
 * "About" and what it is: the thing on the page beside the chat, or what was pointed at there. ×
 * takes away what was pointed at first, then the page's own thing (./box-about.ts).
 */
export function AboutLine({ about, workspaceId, onClear }: { about: BoxAbout; workspaceId: string; onClear: () => void }) {
  const icon = useAboutIcon(about, workspaceId);
  return (
    <div className="flex min-w-0 items-center gap-2 px-1.5 @min-[600px]/composer:px-2">
      <span className="shrink-0 text-[12px] leading-4 text-muted-foreground">About</span>
      <span className={CHIP} title={about.label} data-about={about.kind}>
        {icon ? (
          <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center">
            {icon}
          </span>
        ) : null}
        <span className="truncate">{about.label}</span>
        <Remove name={about.label} onRemove={onClear} />
      </span>
    </div>
  );
}

/** A file of the workspace that rides along, by what it is, as its tab says: a project.md its project, a MEMORY.md "Fernway memory". */
export function FileChip({ file, onRemove }: { file: PickedFile; onRemove: () => void }) {
  const tree = useTreeState();
  const node = getNode(tree, file.id);
  const name = node ? itemTitleOf(node, tree) : (file.name ?? "File");
  return (
    <span className={cn(CHIP, "max-w-60")} title={node?.path ?? name}>
      <NodeMark id={file.id} name={name} />
      <span className="truncate">{name}</span>
      <Remove name={name} onRemove={onRemove} />
    </span>
  );
}

/**
 * A pasted or dropped file: a thumbnail for an image, its upload's progress, and ×. A failed one says
 * why (its title, and to screen readers) and is left out of the message.
 */
export function UploadChip({ upload, onRemove }: { upload: ChatUpload; onRemove: () => void }) {
  const failed = upload.status === "failed";
  const percent = Math.round(upload.progress * 100);
  const state = failed ? (upload.error ?? "Not uploaded") : upload.status === "uploading" ? `Uploading, ${percent}%` : "Uploaded";
  return (
    <span
      data-upload={upload.status}
      title={`${upload.name} · ${sizeLabel(upload.size)}${failed ? ` · ${state}` : ""}`}
      className={cn(CHIP, "max-w-60 overflow-hidden", failed && "text-destructive")}
    >
      {upload.preview ? (
        <img src={upload.preview} alt="" className="size-4 shrink-0 rounded-[3px] object-cover" />
      ) : (
        <NodeIcon name={upload.name} mediaType={upload.type || null} role="file" className="size-3.5 shrink-0" />
      )}
      <span className="truncate">{upload.name}</span>
      {upload.status === "uploading" ? <span className="shrink-0 font-normal text-muted-foreground tabular-nums">{percent}%</span> : null}
      {failed ? <span className="shrink-0 font-normal">Failed</span> : null}
      <span className="sr-only">{state}</span>
      <Remove name={upload.name} onRemove={onRemove} />
      {upload.status === "uploading" ? (
        <span aria-hidden className="absolute bottom-0 left-0 h-0.5 bg-primary transition-[width]" style={{ width: `${percent}%` }} />
      ) : null}
    </span>
  );
}

/** The files that ride along, wrapping under the thing the message is about. */
export function ChipRow({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-wrap gap-1.5 px-1.5 @min-[600px]/composer:px-2">{children}</div>;
}
