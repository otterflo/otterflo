import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { HistoryIcon, HugeiconsIcon, InformationCircleIcon, MessageEdit01Icon, PencilEdit01Icon } from "@otterflo/ui/lib/icons";
import { InlineEditor } from "@/features/guide/inline-editor";
import { useKeptEdit } from "@/features/guide/kept-edit";
import { timeAgo } from "@/features/chats/format";
import { CardStrip, SettingsCard, SkeletonRows } from "@/features/settings/settings-page";
import { isApiError } from "@/lib/http/errors";
import { useLayerChange } from "./api";
import { authorLine, PERSONAL_WARNING, within } from "./model";
import type { InstructionLayer, StoredScope } from "./types";
import { VersionsDialog } from "./versions-dialog";

/*
 * One stored layer on Settings › Agent instructions (contracts/agents-anywhere.md, "Instructions"):
 * the text as agents read it, who changed it last, its History, and Edit for whoever may change it; a
 * member sees "Suggest a change" on the workspace's instead.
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
  // The text as it was when someone began, and the version a save is based on: theirs, once the person was told of it.
  const [kept, setEdited] = useKeptEdit<{ content: string; version: number | null }>(`guide.${workspaceId}.${scope}`);
  const edited = canEdit ? kept : null;
  const [history, setHistory] = useState(false);
  const { save } = useLayerChange(workspaceId, scope);
  if (!layer) return <SkeletonRows rows={2} />;

  const submit = (content: string) =>
    save.mutate(
      { content, baseVersion: edited?.base.version ?? layer.version },
      {
        onSuccess: () => {
          setEdited(null);
          toast.success(scope === "personal" ? "Saved your instructions" : "Saved the workspace's instructions", { description: "Agents read them from their next start." });
        },
        onError: (error) => {
          const isConflict = isApiError(error, "conflict");
          if (isConflict && edited) setEdited({ words: content, base: { ...edited.base, version: null } });
          toast.error(isConflict ? "Someone changed them while you edited" : "Couldn't save them", {
            description: isConflict ? "Your text is still here. Look at theirs in History, then save again." : error.message,
          });
        },
      },
    );

  return (
    <SettingsCard>
      <div className="flex min-h-11 flex-wrap items-center gap-2 border-b border-border px-5 py-2">
        <span className="min-w-0 flex-[1_1_160px] truncate text-xs text-muted-foreground">
          {layer.version > 0 && layer.updatedBy ? `Version ${layer.version} · ${authorLine(layer.updatedBy)} · ${within(timeAgo(layer.updatedAt))}` : "No version yet"}
        </span>
        <div className="flex shrink-0 items-center gap-2 empty:hidden">
          {layer.version > 0 ? (
            <Button variant="ghost" size="sm" onClick={() => setHistory(true)}>
              <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.75} data-icon="inline-start" />
              History
            </Button>
          ) : null}
          {edited ? null : canEdit ? (
            <Button variant="outline" size="sm" onClick={() => setEdited({ base: { content: layer.content, version: layer.version }, words: layer.content })}>
              <HugeiconsIcon icon={PencilEdit01Icon} strokeWidth={1.75} data-icon="inline-start" />
              Edit
            </Button>
          ) : onSuggest ? (
            <Button variant="outline" size="sm" onClick={onSuggest}>
              <HugeiconsIcon icon={MessageEdit01Icon} strokeWidth={1.75} data-icon="inline-start" />
              Suggest a change
            </Button>
          ) : null}
        </div>
      </div>
      {edited ? (
        <div className="px-3 pt-1 pb-3">
          <InlineEditor
            label={scope === "personal" ? "Your instructions" : "Instructions for every agent"}
            initial={edited.base.content}
            words={edited.words}
            onWords={(words) => setEdited({ ...edited, words })}
            limit={scope}
            placeholder={PLACEHOLDER[scope]}
            saving={save.isPending}
            onSave={submit}
            onCancel={() => setEdited(null)}
            className="text-sm leading-5"
          />
        </div>
      ) : layer.content.trim() ? (
        <div dir="auto" className="max-h-[260px] overflow-auto px-5 py-3 text-sm wrap-anywhere whitespace-pre-wrap">
          {layer.content}
        </div>
      ) : (
        <p className="px-5 py-3 text-sm text-muted-foreground">{EMPTY[scope]}</p>
      )}
      {scope === "personal" ? <CardStrip icon={InformationCircleIcon}>{PERSONAL_WARNING}</CardStrip> : null}
      <VersionsDialog open={history} onClose={() => setHistory(false)} scope={scope} canEdit={canEdit} />
    </SettingsCard>
  );
}
