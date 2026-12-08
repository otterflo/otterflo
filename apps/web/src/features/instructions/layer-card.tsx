import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import { VersionList, VersionRow } from "@otterflo/ui/components/version-history";
import { Clock01Icon, HugeiconsIcon, InformationCircleIcon, MessageEdit01Icon, PencilEdit02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { isApiError } from "@/lib/http/errors";
import { timeAgo } from "@/features/chats/format";
import { versionTime } from "@/features/files/history";
import { instructionVersionsQuery, useLayerChange } from "./api";
import { authorLine, limitText, PERSONAL_WARNING, versionDetail, within } from "./model";
import type { InstructionLayer, InstructionVersion, StoredScope } from "./types";

/*
 * One stored layer on Settings › Agent instructions (contracts/agents-anywhere.md, "Instructions"):
 * the text as agents read it, who changed it last, its versions (view and Restore), and Edit for
 * whoever may change it; a member sees "Suggest a change" on the workspace's instead.
 */

const EMPTY: Record<StoredScope, string> = {
  workspace: "Nothing yet. What you write here, every agent in the workspace reads first: in runs, in people's own terminals and on their computers.",
  personal: "Nothing yet. What you write here only your own agents read: how you like answers, your tools, your conventions.",
};

const PLACEHOLDER: Record<StoredScope, string> = {
  workspace: "Write in American English.\nAsk before deleting anything in /Finance.",
  personal: "I like short, plain answers.\nI use pnpm, never npm.",
};

export function LayerCard({
  workspaceId,
  scope,
  layer,
  canEdit,
  onSuggest,
}: {
  workspaceId: string;
  scope: StoredScope;
  layer: InstructionLayer | undefined;
  canEdit: boolean;
  /** A member's way to change the workspace's: a request for the owners and admins. */
  onSuggest?: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [history, setHistory] = useState(false);
  const { save } = useLayerChange(workspaceId, scope);
  if (!layer) return <Skeleton className="h-[150px] rounded-xl" />;
  const editing = draft !== null;
  const count = limitText(scope, draft ?? layer.content);

  const submit = () => {
    if (draft === null || count.over) return;
    save.mutate(
      { content: draft, baseVersion: layer.version },
      {
        onSuccess: () => {
          setDraft(null);
          toast.success(scope === "personal" ? "Saved your instructions" : "Saved the workspace's instructions", { description: "Agents read them from their next start." });
        },
        onError: (error) =>
          toast.error(isApiError(error, "conflict") ? "Someone changed them while you edited" : "Couldn't save them", {
            description: isApiError(error, "conflict") ? "Your text is still here. Look at theirs in History, then save again." : error.message,
          }),
      },
    );
  };

  return (
    <div className={cn("flex flex-col rounded-xl border bg-background", editing ? "border-border-focus" : "border-border")}>
      <div className="flex min-h-11 items-center gap-2 border-b border-border py-1.5 pr-2 pl-3.5">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
          {layer.version > 0 && layer.updatedBy ? (
            <span className="truncate">
              Version {layer.version} · {authorLine(layer.updatedBy)} · {within(timeAgo(layer.updatedAt))}
            </span>
          ) : (
            <span>No version yet</span>
          )}
        </span>
        {layer.version > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => setHistory(true)}>
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} data-icon="inline-start" />
            History
          </Button>
        ) : null}
        {editing ? null : canEdit ? (
          <Button variant="outline" size="sm" onClick={() => setDraft(layer.content)}>
            <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.75} data-icon="inline-start" />
            Edit
          </Button>
        ) : onSuggest ? (
          <Button variant="outline" size="sm" onClick={onSuggest}>
            <HugeiconsIcon icon={MessageEdit01Icon} strokeWidth={1.75} data-icon="inline-start" />
            Suggest a change
          </Button>
        ) : null}
      </div>
      {editing ? (
        <div className="flex flex-col gap-2 p-2.5">
          <Textarea
            autoFocus
            aria-label={scope === "personal" ? "Your instructions" : "Instructions for every agent"}
            value={draft}
            placeholder={PLACEHOLDER[scope]}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                submit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setDraft(null);
              }
            }}
            className="max-h-[420px] min-h-[160px] border-none bg-transparent px-1.5 font-mono text-[13px] leading-5 focus-visible:border-none"
          />
          <div className="flex items-center gap-2 px-1">
            <span className={cn("text-xs tabular-nums", count.over ? "font-medium text-destructive" : "text-muted-foreground")}>{count.text}</span>
            <span className="flex-1" />
            <Button variant="ghost" size="sm" shortcut="escape" disabled={save.isPending} onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button size="sm" shortcut="mod+enter" loading={save.isPending} disabled={count.over || draft === layer.content} onClick={submit}>
              Save
            </Button>
          </div>
        </div>
      ) : layer.content.trim() ? (
        <pre className="max-h-[260px] overflow-auto px-3.5 py-3 font-mono text-[13px] leading-5 whitespace-pre-wrap text-foreground">{layer.content}</pre>
      ) : (
        <p className="px-3.5 py-3 text-sm text-muted-foreground">{EMPTY[scope]}</p>
      )}
      {scope === "personal" ? (
        <p className="flex items-start gap-2 rounded-b-xl border-t border-border bg-sidebar px-3.5 py-2.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>{PERSONAL_WARNING}</span>
        </p>
      ) : null}
      <VersionsDialog
        open={history}
        onClose={() => setHistory(false)}
        workspaceId={workspaceId}
        scope={scope}
        current={layer.version}
        canRestore={canEdit}
        onRestored={() => setDraft(null)}
      />
    </div>
  );
}

/** A layer's versions, newest first: pick one to read it, Rewind to bring it back as a new version. */
export function VersionsDialog({
  open,
  onClose,
  workspaceId,
  scope,
  current,
  canRestore,
  onRestored,
}: {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  scope: StoredScope;
  current: number;
  canRestore: boolean;
  onRestored?: () => void;
}) {
  const versions = useQuery({ ...instructionVersionsQuery(workspaceId, scope), enabled: open });
  const { restore } = useLayerChange(workspaceId, scope);
  const [picked, setPicked] = useState<number | null>(null);
  const list = versions.data ?? [];
  const shown: InstructionVersion | undefined = list.find((one) => one.version === (picked ?? current)) ?? list[0];

  const rewind = (version: number) =>
    restore.mutate(version, {
      onSuccess: (layer) => {
        toast.success(`Brought back version ${version}`, { description: `It is version ${layer.version} now.` });
        setPicked(null);
        onRestored?.();
      },
      onError: (error) => toast.error("Couldn't bring it back", { description: error.message }),
    });

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[760px]">
        <DialogHeader>
          <DialogTitle>{scope === "personal" ? "Your instructions' history" : "History of the workspace's instructions"}</DialogTitle>
          <DialogDescription>Every change is kept. Bringing one back makes it the newest version.</DialogDescription>
        </DialogHeader>
        <div className="flex h-[360px] min-h-0 gap-3">
          <VersionList aria-label="Versions" className="flex w-[300px] shrink-0 flex-col gap-0.5 overflow-auto">
            {versions.isPending ? (
              <Skeleton className="h-7" />
            ) : (
              list.map((version) => (
                <VersionRow
                  key={version.version}
                  author={authorLine(version.createdBy)}
                  agent={version.createdBy.agent !== null}
                  detail={versionDetail(version)}
                  time={version.version === current ? "Now" : versionTime(version.createdAt)}
                  selected={shown?.version === version.version}
                  onSelect={() => setPicked(version.version)}
                  onRewind={canRestore && version.version !== current ? () => rewind(version.version) : undefined}
                  rewinding={restore.isPending && restore.variables === version.version}
                />
              ))
            )}
          </VersionList>
          <div className="flex min-w-0 flex-1 flex-col rounded-lg border border-border bg-sidebar">
            <span className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
              {shown ? `Version ${shown.version}${shown.version === current ? " · now" : ""}` : " "}
            </span>
            <pre className="min-h-0 flex-1 overflow-auto px-3 py-2.5 font-mono text-[12.5px] leading-5 whitespace-pre-wrap">{shown?.content || ""}</pre>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
