import { useQuery } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Copy01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { composing } from "@/lib/composing";
import { isApiError } from "@/lib/http/errors";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { canManageWorkspace } from "@/features/settings/permissions";
import { memoryPartsQuery, useMemoryMutation, workspaceMemoryFileQuery } from "./api";
import { memoryFileText, partsFor, type GuidePlace } from "./model";
import type { MemoryPart, WorkspaceMemoryFile } from "./types";

/*
 * For Agents (contracts/memory.md, "For Agents"; Paper 3WVW-0): under each part's raw notes, its
 * MEMORY.md as the file has it, metadata comments included, read only, with Copy. The
 * workspace's own file has Edit for owners and admins: a raw editor that saves on its version.
 */

/** A part's MEMORY.md raw: the right column of the part's card. */
export function RawPartMemory({ workspaceId, place }: { workspaceId: string; place: GuidePlace }) {
  if (place.scope === "workspace") return <RawWorkspaceMemory workspaceId={workspaceId} />;
  return <RawFileMemory workspaceId={workspaceId} place={place} />;
}

function Column({ path, text, loading, action }: { path: string; text: string | null; loading?: boolean; action?: ReactNode }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text ?? "");
      toast.success("Copied what Otterflo remembers here");
    } catch {
      toast.error("Couldn't copy it");
    }
  };
  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex min-h-8 items-center gap-2 pt-1.5 pr-2 pl-3.5">
        <span className="text-xs text-muted-foreground">What Otterflo remembers</span>
        <code className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{path}</code>
        {action}
        {text ? (
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Copy what Otterflo remembers here" onClick={() => void copy()} />}>
              <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
            </TooltipTrigger>
            <TooltipContent>Copy</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      {loading ? (
        <div className="flex flex-col gap-2 px-3.5 pt-1 pb-3.5" aria-busy="true">
          <Skeleton className="h-2.5 w-40" />
          <Skeleton className="h-2.5 w-56" />
        </div>
      ) : text?.trim() ? (
        <pre className="max-h-[420px] overflow-auto px-3.5 pt-1 pb-3 font-mono text-[12px] leading-[18px] whitespace-pre-wrap text-foreground">{text}</pre>
      ) : (
        <p className="px-3.5 pt-1 pb-3 text-sm text-muted-foreground">Nothing remembered yet.</p>
      )}
    </div>
  );
}

/** A teamspace's, a project's or the person's own: the file through storage, else written from its rows. */
function RawFileMemory({ workspaceId, place }: { workspaceId: string; place: Exclude<GuidePlace, { scope: "workspace" }> }) {
  const parts = useQuery({ ...memoryPartsQuery(workspaceId), retry: false });
  const teams = useQuery(teamsQuery(workspaceId));
  const { own, projects } = partsFor(parts.data?.parts, place);
  // Where the file goes before it's made: the teamspace's top, or Private's.
  const teamName = place.scope === "team" ? teams.data?.find((team) => team.id === place.teamId)?.name : null;
  const path = place.scope === "personal" ? "/Private/MEMORY.md" : teamName ? `/${teamName}/MEMORY.md` : "MEMORY.md";
  if (parts.isPending) return <Column path={path} text={null} loading />;
  if (parts.isError || !own) return <Column path={path} text={null} />;
  return (
    <>
      <FileColumn part={own} />
      {projects.map((project) => (
        <div key={project.path} className="border-t border-border">
          <FileColumn part={project} />
        </div>
      ))}
    </>
  );
}

function FileColumn({ part }: { part: MemoryPart }) {
  const tree = useTreeState();
  const session = useWorkspaceStorage();
  const node = nodeAtPath(tree, part.path);
  const file = node?.kind === "file" ? node : undefined;
  const text = useQuery({
    queryKey: ["storage", file?.id ?? "", file?.version ?? 0, "text"],
    queryFn: async () => (await session!.storage.getText(file!.id)).text,
    enabled: Boolean(session && file),
    staleTime: Infinity,
  });
  const raw = file && text.data !== undefined ? text.data : memoryFileText(part);
  return <Column path={part.path} text={raw} loading={Boolean(file) && text.isPending} />;
}

/** The workspace's own file, stored by Otterflo: Edit for owners and admins, in a dialog, on its version. */
function RawWorkspaceMemory({ workspaceId }: { workspaceId: string }) {
  const { workspace } = useActiveWorkspace();
  const file = useQuery({ ...workspaceMemoryFileQuery(workspaceId), retry: false });
  // The file as it was when someone began: a newer one doesn't take away what they typed.
  const [edited, setEdited] = useState<WorkspaceMemoryFile | null>(null);
  const canEdit = canManageWorkspace(workspace.role);
  return (
    <>
      <Column
        path="/MEMORY.md"
        text={file.isError ? null : (file.data?.content ?? null)}
        loading={file.isPending}
        action={
          canEdit && file.data ? (
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setEdited(file.data)}>
              Edit
            </Button>
          ) : null
        }
      />
      <Dialog open={edited !== null} onOpenChange={(open) => !open && setEdited(null)}>
        {edited ? <WorkspaceFileForm workspaceId={workspaceId} content={edited.content} version={edited.version} onClose={() => setEdited(null)} /> : null}
      </Dialog>
    </>
  );
}

/** The workspace's MEMORY.md as text, comments included: Save writes a new version on the one read. */
function WorkspaceFileForm({ workspaceId, content, version, onClose }: { workspaceId: string; content: string; version: number; onClose: () => void }) {
  const fieldId = useId();
  const [draft, setDraft] = useState(content);
  const save = useMemoryMutation(workspaceId, (client, input: { content: string; baseVersion: number }) => client.putWorkspaceFile(workspaceId, input.content, input.baseVersion));
  const commit = () => {
    if (draft === content || save.isPending) return;
    save.mutate(
      { content: draft, baseVersion: version },
      {
        onSuccess: () => {
          onClose();
          toast.success("Saved What Otterflo remembers", { description: "Agents read it from their next start." });
        },
        onError: (error) =>
          toast.error(isApiError(error, "conflict") ? "Someone changed it while you edited" : "Couldn't save it", {
            description: isApiError(error, "conflict") ? "Your text is still here. Copy it, close this to see theirs, then edit again." : error.message,
          }),
      },
    );
  };
  return (
    <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-[640px]">
      <DialogHeader>
        <DialogTitle>Edit What Otterflo remembers</DialogTitle>
        <DialogDescription>The workspace's /MEMORY.md as agents read it. One fact per line; keep the comment at the end of each line, change the words freely.</DialogDescription>
      </DialogHeader>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          commit();
        }}
      >
        <Textarea
          id={fieldId}
          autoFocus
          aria-label="What Otterflo remembers for everyone"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !composing(event.nativeEvent)) {
              event.preventDefault();
              commit();
            }
          }}
          className="max-h-[420px] min-h-[240px] font-mono text-[12px] leading-[18px]"
        />
        <DialogFooter>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
          <Button type="submit" shortcut="mod+enter" loading={save.isPending} disabled={draft === content}>
            Save
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
