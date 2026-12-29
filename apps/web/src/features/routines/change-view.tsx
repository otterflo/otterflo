import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FactList } from "@otterflo/ui/components/fact-list";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { lineHunks, linesOf, type Marked } from "@/features/changes/line-diff";
import { ChangeHead } from "@/features/changes/thing-change";
import { wordDiff } from "@/features/changes/word-diff";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { errorText, versionsQuery } from "./api";
import { changedFacts, type ChangedFact, type Names } from "./change-words";
import type { Routine, UpdateRoutineInput } from "./types";
import { useSaveRoutine } from "./use-save-routine";
import { backToInput, instructionsAt, routineChanges, withoutChangeInput, type RoutineChange } from "./versions";

/*
 * One change of a routine in the place of its page: each setting as it was and as it became, its
 * instructions with what went and what came, and for its owner what takes it back.
 */

const MARKS = {
  removed: "rounded-[4px] bg-tag-red px-1 text-tag-red-foreground line-through",
  added: "rounded-[4px] bg-tag-green px-1 text-tag-green-foreground no-underline forced-colors:underline",
} as const;

export function ChangeView({
  routine,
  change,
  changes,
  names,
  onBack,
  onDone,
}: {
  routine: Routine;
  change: RoutineChange;
  /** All of them, the newest first. */
  changes: readonly RoutineChange[];
  names: Names;
  /** Back to the list, where that isn't beside the page. */
  onBack?: () => void;
  /** It was taken back: the routine as it is now. */
  onDone: (now: Routine) => void;
}) {
  const facts = useMemo(() => changedFacts(change, names), [change, names]);
  const { before, after } = change;
  const hidden = change.kind === "changed" && !(before && after);
  return (
    <div className="flex flex-col">
      <ChangeHead change={change} onBack={onBack} className="pt-0">
        {routine.canEdit ? <TakeBack routine={routine} change={change} changes={changes} onDone={onDone} /> : null}
      </ChangeHead>
      <div className="flex flex-col gap-6 pt-6">
        {hidden ? <p className="text-sm text-muted-foreground">It was in a folder you can't open then, so what it said isn't shown.</p> : null}
        {facts.length ? <FactList rows={facts.map((fact) => ({ label: fact.label, value: <BeforeAfter fact={fact} /> }))} /> : null}
        {before?.instruction !== undefined && after?.instruction !== undefined ? (
          <ChangedText before={before.instruction} after={after.instruction} />
        ) : change.kind === "changed" ? null : (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm text-muted-foreground">{change.kind === "created" ? "What it did when it was made" : "What it did then"}</h3>
            <ChangedText before={instructionsAt(change, changes, routine.instruction)} />
          </section>
        )}
      </div>
    </div>
  );
}

const BeforeAfter = ({ fact: { before, after } }: { fact: ChangedFact }) => (
  <span className="flex flex-col items-start gap-1">
    <del className={cn(MARKS.removed, "-mx-1")}>{before}</del>
    <ins className={cn(MARKS.added, "-mx-1")}>{after}</ins>
  </span>
);

/** The instructions, line by line. Where one line took the place of another, only the words that differ are marked. */
function ChangedText({ before, after = before }: { before: string; after?: string }) {
  const lines = useMemo(() => {
    const was = linesOf(before);
    const all: ReactNode[] = [];
    let at = 1;
    const keepTo = (line: number) => {
      for (; at < line; at++) all.push(was[at - 1]);
    };
    for (const { before: from, removed, added } of lineHunks(before, after)) {
      keepTo(from);
      if (removed.length === added.length) all.push(...removed.map((line, index) => <Words parts={wordDiff(line, added[index]!)} />));
      else all.push(...removed.map((line) => (line.trim() ? <del className={MARKS.removed}>{line}</del> : null)), ...added.map((line) => (line.trim() ? <ins className={MARKS.added}>{line}</ins> : null)));
      at += removed.length;
    }
    keepTo(was.length + 1);
    return all.filter((line) => line !== null && line !== "" && !(typeof line === "string" && !line.trim()));
  }, [before, after]);
  return (
    <div className="flex flex-col gap-2.5 text-md leading-[26px] text-foreground">
      {lines.map((line, index) => (
        <p key={index} dir="auto" className="wrap-anywhere whitespace-pre-wrap">
          {line}
        </p>
      ))}
    </div>
  );
}

const Words = ({ parts }: { parts: readonly Marked[] }) => (
  <>
    {parts.map(({ text, mark }, index) => {
      const Part = mark === "removed" ? "del" : mark === "added" ? "ins" : "span";
      return (
        <Part key={index} className={mark && MARKS[mark]}>
          {text}
        </Part>
      );
    })}
  </>
);

/** "Undo just this" and "Go back to this version", where each is possible. Both are changes like any other, with a line of their own. */
function TakeBack({ routine, change, changes, onDone }: { routine: Routine; change: RoutineChange; changes: readonly RoutineChange[]; onDone: (now: Routine) => void }) {
  const { me, workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const tree = useTreeState();
  const save = useSaveRoutine(routine.id);
  const without = useWithout(change, changes, routine.instruction);
  const [pressed, setPressed] = useState<"undo" | "back" | null>(null);

  const send = (how: "undo" | "back", said: string) => {
    if (save.isPending) return;
    setPressed(how);
    save.mutate(
      async (now) => {
        // Of what is known at this moment, not of what the page read a while ago.
        const newest = routineChanges(await queryClient.fetchQuery(versionsQuery(workspace.id, now)), now, { tree, me: me.user.id });
        const input = how === "undo" ? await withoutChangeInput(change, newest, now.instruction) : backToInput(change, newest);
        if (!input) throw new Error(how === "undo" ? "The same thing was changed again since. Undo that first." : "That is how it is now.");
        return input;
      },
      {
        onSuccess: (now) => {
          toast.success(said);
          onDone(now);
        },
        onError: (error) => toast.error("Couldn't change it", { description: errorText(error) }),
        onSettled: () => setPressed(null),
      },
    );
  };

  const isOut = without !== null && without !== undefined && Object.keys(without).length === 0;
  return (
    <>
      {isOut ? <span className="text-xs text-muted-foreground">Undone since</span> : null}
      {without && !isOut ? (
        <Button variant="outline" loading={pressed === "undo"} disabled={save.isPending} onClick={() => send("undo", "Undone")}>
          Undo just this
        </Button>
      ) : null}
      {backToInput(change, changes) ? (
        <Button variant="outline" loading={pressed === "back"} disabled={save.isPending} onClick={() => send("back", "It is as it was then")}>
          Go back to this version
        </Button>
      ) : null}
    </>
  );
}

/** What takes this change out again; null when nothing can say that, undefined until it is known. */
function useWithout(change: RoutineChange, changes: readonly RoutineChange[], instruction: string): UpdateRoutineInput | null | undefined {
  const [without, setWithout] = useState<{ of: string; input: UpdateRoutineInput | null }>();
  useEffect(() => {
    let isOver = false;
    void withoutChangeInput(change, changes, instruction)
      .catch(() => null)
      .then((input) => {
        if (!isOver) setWithout({ of: change.key, input });
      });
    return () => {
      isOver = true;
    };
  }, [change, changes, instruction]);
  return without?.of === change.key ? without.input : undefined;
}
