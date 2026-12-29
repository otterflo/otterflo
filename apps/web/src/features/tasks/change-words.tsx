import { useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { ArrowUp02Icon, HugeiconsIcon, Edit02Icon } from "@otterflo/ui/lib/icons";
import { DictationControl } from "@/features/chats/dictation/dictation-control";
import { insertDictation } from "@/features/chats/dictation/insert-text";
import { draftsOf, useDraftPart } from "@/features/chats/drafts";
import { offerToAsk } from "@/features/spend/ask";
import { agentDisplayName } from "@/lib/agents";
import { errorMessage } from "./api";
import { useStartRun } from "./queries";
import type { Run, TaskRunning } from "./types";
import { againInput } from "./what-changed";
import { WordsLine } from "./words-line";

/** As many characters as the API takes with a start. */
const MOST = 4_000;

/** Where these words are kept until they are sent, with the chats' own: leaving the page or loading it again loses nothing. */
const draftKey = (taskId: string) => `task:${taskId}:change`;

/** What a person wrote about a task's finished work and hasn't sent. */
export const useChangeWords = (workspaceId: string, taskId: string | null): string => useDraftPart(draftsOf(workspaceId), draftKey(taskId ?? ""), ({ text }) => text);

/**
 * "What should change?", the last line under what an agent changed. The words start the same agent again
 * on what is there. They stay where they were written until it has them: when somebody else was faster,
 * when it can't start, without a connection.
 */
export function ChangeWords({
  workspaceId,
  taskId,
  run,
  running,
  me,
}: {
  workspaceId: string;
  taskId: string;
  /** The finished work they are about. */
  run: Run;
  /** An agent that works on the task meanwhile: nothing goes out until it is done. */
  running: TaskRunning | null;
  me: string;
}) {
  const queryClient = useQueryClient();
  const drafts = draftsOf(workspaceId);
  const key = draftKey(taskId);
  const words = useChangeWords(workspaceId, taskId);
  const start = useStartRun(workspaceId, taskId);
  const field = useRef<HTMLTextAreaElement>(null);
  /** The words that are on their way. A second ↵ comes before the page has heard of the first. */
  const going = useRef(false);
  const note = words.trim();

  const send = async () => {
    if (!note || running || going.current) return;
    going.current = true;
    const input = againInput(run, me, note);
    try {
      await start.mutateAsync(input);
      drafts.write(key, "");
    } catch (error) {
      if (!offerToAsk(error, { workspaceId, queryClient, input: { task: { taskId, ...input } } })) {
        toast.error(`${agentDisplayName(run.agent)} didn't start`, { description: errorMessage(error, "Your words are still here. Try again in a moment.") });
      }
    } finally {
      going.current = false;
    }
  };
  const dictated = (text: string) => {
    const box = field.current;
    const { value, caret } = insertDictation(drafts.get(key).text, box?.selectionStart ?? words.length, box?.selectionEnd ?? words.length, text);
    drafts.write(key, value.slice(0, MOST));
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(caret, caret);
    });
  };

  return (
    // The microphone's key is heard here, and only here.
    <ShortcutScope data-slot="change-words" className="flex min-w-0 flex-col">
      <WordsLine
        icon={Edit02Icon}
        label="What should change?"
        value={words}
        onChange={(value) => drafts.write(key, value)}
        onSend={() => void send()}
        sending={start.isPending}
        maxLength={MOST}
        fieldRef={field}
        className="min-h-12 px-3.5"
        iconClassName="mt-4"
        fieldClassName="py-[13px] text-[15px] leading-[22px]"
      >
        <span className="-mr-1 flex h-12 shrink-0 items-center gap-1 empty:hidden">
          <DictationControl draftKey={key} onText={dictated} disabled={start.isPending} />
          {note ? (
            <KeyTooltip keys="enter">
              <button
                type="button"
                aria-label={start.isPending ? "Sending" : "Send"}
                disabled={start.isPending || running !== null}
                onClick={() => void send()}
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-send text-send-foreground transition-colors outline-none hover:bg-send/85 focus-visible:bg-send/85 disabled:pointer-events-none disabled:bg-send-empty disabled:text-send-empty-foreground"
              >
                {start.isPending ? <Spinner variant="current" aria-hidden /> : <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} aria-hidden className="size-4" />}
              </button>
            </KeyTooltip>
          ) : null}
        </span>
      </WordsLine>
      {running && note ? (
        <p role="status" className="-mt-1.5 pr-3.5 pb-3 pl-10 text-xs text-muted-foreground">
          {running.agentName} is still working on this. You can send it once that is done.
        </p>
      ) : null}
    </ShortcutScope>
  );
}
