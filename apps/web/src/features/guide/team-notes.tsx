import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { PencilEdit01Icon } from "@otterflo/ui/lib/icons";
import { useLastChange } from "@/features/changes/use-last-change";
import { fileTextQuery } from "@/features/files/content";
import { useCanWrite } from "@/features/files/use-teams";
import { teamFilePath } from "@/features/instructions/model";
import { SuggestDialog, type SuggestTarget } from "@/features/instructions/suggest-dialog";
import { mapKeys } from "@/features/workspace-map/api";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath, type TreeNode } from "@/lib/tree/tree-state";
import { GuideSection, Nothing, SectionAction } from "./guide-section";
import { GuideText } from "./guide-text";
import { InlineEditor } from "./inline-editor";
import { useKeptEdit } from "./kept-edit";
import { newTeamNotes, savedTeamNotes, teamNotesBody, teamNotesShown } from "./model";
import { TextSkeleton } from "./stored-part";

/** A team folder's own notes, the `AGENTS.md` at its top. Undefined where there is none. */
export function useNotesFile(team: Pick<Team, "name"> | null): TreeNode | undefined {
  const tree = useTreeState();
  const node = team ? nodeAtPath(tree, teamFilePath(team.name)) : undefined;
  return node?.kind === "file" ? node : undefined;
}

/** The notes, edited where they stand by whoever may change the folder. Everyone else on the team suggests a change. */
export function TeamNotes({ team, file }: { team: Team; file: TreeNode | undefined }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const session = useWorkspaceStorage();
  const { loaded } = useTreeState();
  const canWrite = useCanWrite()(team.rootId);
  const text = useQuery({ ...fileTextQuery(session?.storage as NonNullable<typeof session>["storage"], workspace.id, file?.id ?? "", file?.version ?? null), enabled: Boolean(session && file) });
  const mark = useLastChange(file);
  // The file as it was when someone began: a save says it is based on that, whoever saved meanwhile.
  const [kept, setEdited] = useKeptEdit<{ file: Pick<TreeNode, "id" | "version"> | null; original: string }>(`guide.${workspace.id}.team.${team.id}`);
  const edited = canWrite ? kept : null;
  const [saving, setSaving] = useState(false);
  const [suggesting, setSuggesting] = useState<SuggestTarget | null>(null);
  const isReading = !loaded || (file !== undefined && text.isPending);
  const original = file ? (text.data?.text ?? "") : "";
  const body = teamNotesBody(original, team.name);

  const save = async (draft: string) => {
    if (!session || !edited) return;
    setSaving(true);
    try {
      const { base } = edited;
      if (base.file) await session.storage.saveContent(base.file.id, savedTeamNotes(base.original, team.name, draft), { baseVersion: base.file.version ?? 1, mediaType: "text/markdown" });
      else await session.storage.createFile({ parentId: team.rootId, name: "AGENTS.md", body: newTeamNotes(team.name, draft), mediaType: "text/markdown" });
      setEdited(null);
      toast.success(`Saved ${team.name} notes`, { description: "Agents working there read them from their next start." });
      void queryClient.invalidateQueries({ queryKey: mapKeys.map(workspace.id) });
    } catch (error) {
      // Taken: someone wrote the first notes meanwhile.
      const isConflict = isApiError(error, "conflict") || isApiError(error, "name_taken");
      toast.error(isConflict ? "Someone changed them while you edited" : "Couldn't save them", {
        description: isConflict ? "Your text is still here. Copy it, cancel to see theirs, then edit again." : error instanceof Error ? error.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <GuideSection
      title="Notes"
      action={
        edited || text.isError ? null : (
          <SectionAction
            icon={PencilEdit01Icon}
            disabled={isReading}
            onClick={() => (canWrite ? setEdited({ base: { file: file ? { id: file.id, version: file.version } : null, original }, words: body }) : setSuggesting({ scope: "team", team: { id: team.id, name: team.name }, content: original, version: file?.version ?? 0 }))}
          >
            {!canWrite ? "Suggest a change" : file ? "Edit" : "Write"}
          </SectionAction>
        )
      }
    >
      {edited ? (
        <InlineEditor
          label={`${team.name} notes`}
          initial={teamNotesBody(edited.base.original, team.name)}
          words={edited.words}
          onWords={(words) => setEdited({ ...edited, words })}
          limit="team"
          placeholder={`How ${team.name} likes things done: its voice, who approves what, where drafts go.`}
          saving={saving}
          onSave={(draft) => void save(draft)}
          onCancel={() => setEdited(null)}
        />
      ) : isReading ? (
        <TextSkeleton />
      ) : text.isError && file ? (
        <Nothing>Can't load the notes.</Nothing>
      ) : body ? (
        <div className="pt-0.5">
          <GuideText isFile text={teamNotesShown(original, team.name)} mark={mark} />
        </div>
      ) : (
        <Nothing>{`No notes yet. Agents working in ${team.name} read only How we work${canWrite ? " and each person's own" : ""}.`}</Nothing>
      )}
      <SuggestDialog workspaceId={workspace.id} target={suggesting} onClose={() => setSuggesting(null)} />
    </GuideSection>
  );
}
