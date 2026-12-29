import { Link } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";
import { AskButton, askable } from "@otterflo/ui/components/ask-button";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { pointedRing } from "@otterflo/ui/components/pointed";
import { toast } from "@otterflo/ui/components/sonner";
import { SoftPanel } from "@otterflo/ui/components/soft-panel";
import { HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { useNow } from "@/lib/use-now";
import { firstName } from "@/features/chats/format";
import { errorText } from "./api";
import { triggerIcon } from "./bits";
import { draftProblems, updateInput } from "./form";
import { nextLine, nextWords, noRunsLeft } from "./next-run";
import { usePart } from "./pointing";
import { TriggersField } from "./triggers-field";
import { describeTrigger } from "./triggers";
import type { Routine } from "./types";
import { useRoutineDraft } from "./use-routine-draft";
import { useSaveRoutine } from "./use-save-routine";

/**
 * What starts a routine, and when it runs next. Its owner opens it and changes it there; everybody else
 * reads it.
 */
export function WhenRow({ routine, onSecret }: { routine: Routine; /** A webhook that was added has one, shown this once. */ onSecret: (secret: string) => void }) {
  const [editing, setEditing] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const editor = useId();
  const now = useNow();
  const [first, ...more] = routine.triggers;
  const all = routine.triggers.map((trigger) => describeTrigger(trigger));
  const words = first ? `${all[0]}${more.length ? ` and ${more.length} more` : ""}` : "Nothing starts it";
  const next = nextLine(nextWords(routine, now));
  const usedUp = routine.state === "active" && noRunsLeft(routine);
  const { pointed, onAsk } = usePart({ kind: "schedule", id: "triggers", label: "When it runs", text: all.join("\n") });

  const close = () => {
    setEditing(false);
    button.current?.focus();
  };

  const nextUp = [usedUp && "No runs left today", next].filter(Boolean).join(" · ");
  // It never wraps by itself: that would leave an empty line.
  const ask = <AskButton place="line" onAsk={onAsk} />;
  return (
    <div className="flex flex-col gap-3">
      <div className={cn(askable, "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1")}>
        <span className="flex max-w-full min-w-0 items-center gap-3">
          {routine.canEdit ? (
            <ChoiceButton ref={button} icon={first && triggerIcon(first)} aria-expanded={editing} aria-controls={editing ? editor : undefined} onClick={() => setEditing(!editing)} className={pointed ? pointedRing : undefined}>
              {words}
            </ChoiceButton>
          ) : (
            <span className={cn("flex min-h-7 min-w-0 items-center gap-[7px] rounded-[7px] text-sm font-medium", pointed && cn(pointedRing, "-mx-2 px-2"))}>
              {first ? <HugeiconsIcon icon={triggerIcon(first)} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : null}
              <span className="min-w-0 wrap-anywhere">{words}</span>
            </span>
          )}
          {nextUp ? null : ask}
        </span>
        {nextUp ? (
          <span className="flex min-w-0 items-center gap-3 text-sm text-muted-foreground">
            <span className="min-w-0">{nextUp}</span>
            {ask}
          </span>
        ) : null}
      </div>
      {routine.canEdit || routine.pausedReason === "owner_left" ? null : <p className="-mt-1.5 text-sm text-muted-foreground">Only {firstName(routine.owner.name)} can change this</p>}
      {more.length && !editing ? (
        <ul className="flex flex-col gap-1.5" aria-label="All of what starts it">
          {routine.triggers.map((trigger, index) => (
            <li key={trigger.id} className="flex min-w-0 items-start gap-[7px] text-sm text-muted-foreground">
              <HugeiconsIcon icon={triggerIcon(trigger)} strokeWidth={1.75} aria-hidden className="mt-[3px] size-3.5 shrink-0" />
              <span className="min-w-0 wrap-anywhere">{all[index]}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {editing ? (
        <WhenEditor
          id={editor}
          routine={routine}
          onDone={(saved) => {
            close();
            if (saved?.webhookSecret) onSecret(saved.webhookSecret);
          }}
        />
      ) : null}
    </div>
  );
}

function WhenEditor({ id, routine, onDone }: { id: string; routine: Routine; /** Without a routine: nothing was changed. */ onDone: (saved?: Routine) => void }) {
  const { draft, change, onTopOf } = useRoutineDraft(routine);
  const [tried, setTried] = useState(false);
  const save = useSaveRoutine(routine.id);
  const problems = draftProblems(draft).filter(({ field }) => field === "triggers");

  const submit = () => {
    setTried(true);
    if (problems.length || save.isPending) return;
    save.mutate(
      (now) => {
        const { triggers } = updateInput(onTopOf(now), now);
        return triggers ? { triggers } : null;
      },
      { onSuccess: onDone, onError: (error) => toast.error("Couldn't save when it runs", { description: errorText(error) }) },
    );
  };

  return (
    <ShortcutScope className="flex">
      <SoftPanel id={id} title="When it runs" as="h2" className="min-w-0 flex-1 gap-3 px-4 py-4">
        <TriggersField
          triggers={draft.triggers}
          folder={{ teamId: routine.folder.teamId, projectId: routine.folder.projectId, name: routine.folder.name }}
          action={draft.action}
          tried={tried}
          problem={tried ? problems.find(({ triggerKey }) => !triggerKey)?.message : undefined}
          onChange={(triggers) => change({ triggers })}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Link {...at.editRoutine(routine)} className="text-sm text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline">
            All settings
          </Link>
          <span className="flex-1" />
          <Button variant="ghost" shortcut="escape" disabled={save.isPending} onClick={() => onDone()}>
            Cancel
          </Button>
          <Button shortcut="mod+enter" loading={save.isPending} onClick={submit}>
            Save
          </Button>
        </div>
      </SoftPanel>
    </ShortcutScope>
  );
}
