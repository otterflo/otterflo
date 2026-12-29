import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { DetailLine } from "@otterflo/ui/components/page-title";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { guideChange, type Change } from "@/features/changes/change";
import type { Marked } from "@/features/changes/line-diff";
import { ChangeHead } from "@/features/changes/thing-change";
import { useUndoChange } from "@/features/changes/undo-change";
import { useNow } from "@/features/chats/use-now";
import { fileTextQuery } from "@/features/files/content";
import { useLayerChange } from "@/features/instructions/api";
import { MemoryDialog, type MemoryDialogState } from "@/features/memory/memory-dialog";
import { SourceLink, useForget } from "@/features/memory/memory-row";
import { skillsClient, useSkillsSettle } from "@/features/skills/api";
import { skillTarget } from "@/features/skills/model";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { momentTitle } from "@/lib/time";
import type { TreeNode } from "@/lib/tree/tree-state";
import { changedText, changePlace, type GuideChange, type MemoryChange, type SkillsChange, type TextChange } from "./changes";
import { TextSkeleton } from "./stored-part";

/*
 * One change of the Guide's History on the page: a text with what went and what came, what an agent
 * remembered, a skill. Each with the way back.
 */

export function ShownChange({
  change,
  onBack,
  onWentBack,
  notes,
  canEdit,
}: {
  change: GuideChange;
  onBack?: () => void;
  /** An older version is the newest now: show that. */
  onWentBack: () => void;
  /** A team folder's `AGENTS.md`, on its own part of the Guide. */
  notes?: TreeNode;
  /** Whether this person may change the text that is shown. */
  canEdit: (change: TextChange) => boolean;
}) {
  if (change.what === "memory") return <Remembered change={change} onBack={onBack} />;
  if (change.what === "skill") return <SkillChanged change={change} onBack={onBack} />;
  return <TextChanged change={change} onBack={onBack} onWentBack={onWentBack} notes={notes} canEdit={canEdit(change)} />;
}

const Body = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-3 pt-5">{children}</div>;
const Quiet = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground wrap-anywhere">{children}</p>;

function TextChanged({ change, onBack, onWentBack, notes, canEdit }: { change: TextChange; onBack?: () => void; onWentBack: () => void; notes?: TreeNode; canEdit: boolean }) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const { undo, busy } = useUndoChange();
  const { restore } = useLayerChange(workspace.id, change.of === "personal" ? "personal" : "workspace");
  const [restoring, setRestoring] = useState(false);
  const storage = session?.storage as NonNullable<typeof session>["storage"];
  const isFile = change.of === "notes";
  const after = useQuery({ ...fileTextQuery(storage, workspace.id, notes?.id ?? "", change.version), enabled: isFile && Boolean(session && notes) });
  const before = useQuery({ ...fileTextQuery(storage, workspace.id, notes?.id ?? "", change.before), enabled: isFile && Boolean(session && notes) && change.before !== null });
  const texts = !isFile ? change.texts : after.data && (change.before === null || before.data) ? { before: before.data?.text ?? "", after: after.data.text } : null;

  const day = momentTitle(change.at, new Date(useNow(60_000)));
  const goBack = async (version: number) => {
    setRestoring(true);
    try {
      if (!isFile) await restore.mutateAsync(version);
      else if (session && notes) await session.storage.restore(notes.id, version, { baseVersion: notes.version ?? undefined });
      toast.success("Went back to that version", { description: `${day}. Agents read it from their next start.` });
      onWentBack();
    } catch (error) {
      toast.error("Couldn't go back to it", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setRestoring(false);
    }
  };

  // Undo takes one change out and keeps what came after it. What is only for this person has no such merge: the newest one goes back as a whole.
  const undoing: Change | null =
    change.before === null ? null : change.of === "workspace" ? { ...guideChange(change.before), to: change.version } : isFile && notes ? { nodeId: notes.id, path: notes.name, kind: "changed", from: change.before, to: change.version } : null;
  const undoOwn = change.of === "personal" && change.isNewest && change.before !== null;
  return (
    <>
      <ChangeHead change={change} onBack={onBack}>
        {canEdit && (undoing || undoOwn) ? (
          <Button variant="outline" loading={busy || (undoOwn && restoring)} onClick={() => void (undoing ? undo([undoing]) : goBack(change.before!))}>
            {change.isNewest ? "Undo" : "Undo just this"}
          </Button>
        ) : null}
        {canEdit && !change.isNewest ? (
          <Button variant="outline" loading={restoring} onClick={() => void goBack(change.version)}>
            Go back to this version
          </Button>
        ) : null}
      </ChangeHead>
      <Body>
        {change.reason ? <Quiet>{change.reason}</Quiet> : null}
        {change.facts.length > 0 ? (
          <DetailLine>
            {change.facts.map((fact) => (
              <span key={fact}>{fact}</span>
            ))}
          </DetailLine>
        ) : null}
        {texts ? <ChangedText {...texts} /> : after.isError || before.isError || !isFile ? <Quiet>Couldn't read what it said then.</Quiet> : <TextSkeleton />}
      </Body>
    </>
  );
}

const MARKS = {
  removed: "bg-tag-red text-tag-red-foreground line-through",
  added: "bg-tag-green text-tag-green-foreground no-underline forced-colors:underline",
} as const;

/** The whole text, in the size it is read in, with a chip on the words that went and the ones that came. */
function ChangedText({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => changedText(before, after), [before, after]);
  return (
    <div className="flex flex-col gap-1 text-[16px] leading-[26px] wrap-anywhere">
      {lines.map((parts, index) =>
        parts.every(({ text }) => !text.trim()) ? (
          <div key={index} aria-hidden className="h-1" />
        ) : (
          <p key={index} dir="auto" className="whitespace-pre-wrap">
            {parts.map((part, at) => (
              <Fragment key={at}>
                {part.mark === "added" && parts[at - 1]?.mark === "removed" ? " " : null}
                <Words {...part} />
              </Fragment>
            ))}
          </p>
        ),
      )}
    </div>
  );
}

function Words({ text, mark }: Marked) {
  if (!mark || !text.trim()) return text;
  const Chip = mark === "removed" ? "del" : "ins";
  const [, start, words, end] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return (
    <>
      {start}
      <Chip className={cn("rounded-sm box-decoration-clone px-1 py-0.5", MARKS[mark])}>{words}</Chip>
      {end}
    </>
  );
}

/** What an agent remembered: the fact, what it was before, where it holds and where it came from. */
function Remembered({ change, onBack }: { change: MemoryChange; onBack?: () => void }) {
  const { workspace } = useActiveWorkspace();
  const { memory, replacedText } = change.item;
  const forget = useForget(workspace.id);
  const [dialog, setDialog] = useState<MemoryDialogState>(null);
  return (
    <>
      <ChangeHead change={change} title="Remembered something" onBack={onBack}>
        {memory.canUndo || memory.canEdit ? (
          <Button variant="outline" onClick={() => void forget(memory)}>
            Undo
          </Button>
        ) : null}
        {memory.canEdit ? (
          <Button variant="outline" onClick={() => setDialog({ kind: "edit", memory })}>
            Edit
          </Button>
        ) : null}
      </ChangeHead>
      <Body>
        <p dir="auto" className="text-[16px] leading-[26px] wrap-anywhere">
          {memory.text}
        </p>
        {replacedText ? <Quiet>Before: {replacedText}</Quiet> : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>For {changePlace(change, workspace.name)}</span>
          <SourceLink memory={memory} />
        </div>
      </Body>
      <MemoryDialog workspaceId={workspace.id} state={dialog} onClose={() => setDialog(null)} />
    </>
  );
}

function SkillChanged({ change, onBack }: { change: SkillsChange; onBack?: () => void }) {
  const { workspace } = useActiveWorkspace();
  const settle = useSkillsSettle(workspace.id);
  const [undoing, setUndoing] = useState(false);
  const { skill, previousVersion, reason, canUndo } = change.change;
  const undo = async (version: number) => {
    setUndoing(true);
    try {
      await skillsClient().restore(workspace.id, skill.id, version);
      toast.success(`Put ${skill.title} back as it was`);
      settle();
    } catch (error) {
      toast.error("Couldn't undo it", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setUndoing(false);
    }
  };
  return (
    <>
      <ChangeHead change={change} onBack={onBack}>
        {canUndo && previousVersion ? (
          <Button variant="outline" loading={undoing} onClick={() => void undo(previousVersion)}>
            Undo
          </Button>
        ) : null}
        <Link {...skillTarget(skill)} className={buttonVariants({ variant: "outline" })}>
          Open the skill
        </Link>
      </ChangeHead>
      <Body>
        {reason ? (
          <p dir="auto" className="text-[16px] leading-[26px] wrap-anywhere">
            {reason}
          </p>
        ) : null}
        {skill.description ? <Quiet>{skill.description}</Quiet> : null}
        <Quiet>For {changePlace(change, workspace.name)}</Quiet>
      </Body>
    </>
  );
}
