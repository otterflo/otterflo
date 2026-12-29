import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { PencilEdit01Icon } from "@otterflo/ui/lib/icons";
import { lastChangeLabel } from "@/features/changes/use-last-change";
import { changedStretches } from "@/features/changes/last-change";
import { newestVersionsQuery, useLayerChange } from "@/features/instructions/api";
import { SuggestDialog, type SuggestTarget } from "@/features/instructions/suggest-dialog";
import type { InstructionLayer, StoredScope } from "@/features/instructions/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { GuideSection, Nothing, SectionAction } from "./guide-section";
import { GuideText, type TextMark } from "./guide-text";
import { InlineEditor } from "./inline-editor";
import { useKeptEdit } from "./kept-edit";

/*
 * The two texts of the Guide that aren't files: How we work, which every agent of the workspace reads,
 * and Just for you, which only the reader's own do. Each is edited where it stands. A member suggests a
 * change to How we work, which the owners and admins answer.
 */

const WORDS: Record<StoredScope, { title: string; note?: string; empty: string; placeholder: string; saved: string }> = {
  workspace: {
    title: "How we work",
    empty: "Nothing yet. Say who you are, who you work for and how you like things done.",
    placeholder: "Who you are and who you work for.\nShort sentences, American spelling, no jargon.\nNothing goes out without a person's OK.",
    saved: "Saved How we work",
  },
  personal: {
    title: "Just for you",
    note: "Only you and your agents see this",
    empty: "Nothing yet. Tell your own agents what to call you and how you like answers.",
    placeholder: "Call me Alex.\nGive me summaries as short bullet points.",
    saved: "Saved what's just for you",
  },
};

/** The two texts by their names, for a History of both. */
export const storedTitle = (scope: StoredScope) => WORDS[scope].title;

/** What changed last in such a text, unless the reader wrote it, and nothing on one that is all new. */
function useLayerMark(scope: StoredScope, layer: InstructionLayer | undefined): TextMark | null {
  const { workspace, me } = useActiveWorkspace();
  const version = layer?.version ?? 0;
  const by = layer?.updatedBy;
  const isOwn = !by || (by.userId === me.user.id && !by.agent);
  const newest = useQuery({ ...newestVersionsQuery(workspace.id, scope, version), enabled: version > 1 && !isOwn, retry: false }).data;
  return useMemo(() => {
    const [after, before] = newest ?? [];
    if (!after || !before || after.version !== version) return null;
    const { userId, name, agent } = after.createdBy;
    return { hunks: changedStretches(before.content, after.content), label: lastChangeLabel({ by: { userId: userId ?? "", name, agent }, at: after.createdAt }, new Date()) };
  }, [newest, version]);
}

export function StoredPart({ scope, layer, canEdit, more, children }: { scope: StoredScope; layer: InstructionLayer | undefined; canEdit: boolean; /** Something else to do there, before Edit. */ more?: ReactNode; /** Under the text: what agents remember about you. */ children?: ReactNode }) {
  const { workspace } = useActiveWorkspace();
  // The text as it was when someone began: a save says it is based on that, whoever saved meanwhile.
  const [kept, setEdited] = useKeptEdit<Pick<InstructionLayer, "content" | "version">>(`guide.${workspace.id}.${scope}`);
  const edited = canEdit ? kept : null;
  const [suggesting, setSuggesting] = useState<SuggestTarget | null>(null);
  const { save } = useLayerChange(workspace.id, scope);
  const mark = useLayerMark(scope, layer);
  const words = WORDS[scope];

  const submit = (content: string) => {
    if (!edited) return;
    save.mutate(
      { content, baseVersion: edited.base.version },
      {
        onSuccess: () => {
          setEdited(null);
          toast.success(words.saved, { description: "Agents read it from their next start." });
        },
        onError: (error) =>
          toast.error(isApiError(error, "conflict") ? "Someone changed it while you edited" : "Couldn't save it", {
            description: isApiError(error, "conflict") ? "Your text is still here. Copy it, cancel to see theirs, then edit again." : error.message,
          }),
      },
    );
  };

  return (
    <GuideSection
      title={words.title}
      note={words.note && <span className="text-xs">{words.note}</span>}
      action={
        !layer || edited ? null : (
          <>
            {more}
            <SectionAction
              icon={PencilEdit01Icon}
              onClick={() => (canEdit ? setEdited({ base: { content: layer.content, version: layer.version }, words: layer.content }) : setSuggesting({ scope: "workspace", team: null, content: layer.content, version: layer.version }))}
            >
              {canEdit ? "Edit" : "Suggest a change"}
            </SectionAction>
          </>
        )
      }
    >
      {!layer ? (
        <TextSkeleton />
      ) : edited ? (
        <InlineEditor label={words.title} initial={edited.base.content} words={edited.words} onWords={(words) => setEdited({ ...edited, words })} limit={scope} placeholder={words.placeholder} saving={save.isPending} onSave={submit} onCancel={() => setEdited(null)} />
      ) : layer.content.trim() ? (
        <div className="pt-0.5">
          <GuideText text={layer.content} mark={mark} />
        </div>
      ) : (
        <Nothing>{words.empty}</Nothing>
      )}
      {children}
      <SuggestDialog workspaceId={workspace.id} target={suggesting} onClose={() => setSuggesting(null)} />
    </GuideSection>
  );
}

export function TextSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-4 py-2.5">
      <Skeleton className="h-2.5 w-80 max-w-full" />
      <Skeleton className="h-2.5 w-64" />
      <Skeleton className="h-2.5 w-72" />
    </div>
  );
}
