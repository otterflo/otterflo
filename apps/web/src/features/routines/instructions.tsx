import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { AskButton, askable } from "@otterflo/ui/components/ask-button";
import { Button } from "@otterflo/ui/components/button";
import { ChangedBar } from "@otterflo/ui/components/changed-bar";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { pointedRing } from "@otterflo/ui/components/pointed";
import { toast } from "@otterflo/ui/components/sonner";
import { growWithWords } from "@otterflo/ui/lib/grow-field";
import { cn } from "@otterflo/ui/lib/utils";
import { atTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { MentionMarkdown } from "@/features/chats/chat-markdown";
import { errorText } from "./api";
import { meanwhileWords } from "./change-words";
import { LIMITS } from "./form";
import { firstWords, mergedText, placeInText, textBlocks, type TextBlock } from "./instruction-text";
import { usePart } from "./pointing";
import { Tall } from "./tall";
import type { Routine } from "./types";
import { ChangedMeanwhile, useSaveRoutine } from "./use-save-routine";
import { changedLines, type RoutineChange } from "./versions";

/** What someone writes in a routine's instructions and hasn't saved. */
interface Writing {
  /** What stood there as they began. */
  base: string;
  words: string;
}

/** By the routine: its page goes away for its History, or for another one, and the words don't. */
const unsaved = new Map<string, Writing>();

const LINE = 26;
const MOST_LINES = 24;

/** The text's own size, in whatever Markdown draws. */
const LETTERS =
  "text-md leading-[26px] [&_:is(p,li)]:text-md [&_:is(p,li)]:leading-[26px] [&_:is(h3,h4,h5,h6)]:pt-0 [&_:is(h3,h4,h5,h6)]:text-md [&_:is(h3,h4,h5,h6)]:leading-[26px]";

/**
 * What a routine does each time, as its runs read it. What somebody else changed last has a bar beside it.
 * Its owner clicks in it and writes; anybody points at a line to say something about it.
 */
export function Instructions({ routine, changes, onShowChange }: { routine: Routine; changes: readonly RoutineChange[] | null; /** Opens its History at a change. */ onShowChange: (key: string) => void }) {
  const [writing, setWriting] = useState<Writing | null>(() => unsaved.get(routine.id) ?? null);
  /** Where the cursor goes in the field: null leaves the keyboard where it is. */
  const [cursor, setCursor] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const now = useNow(60_000);
  const { instruction, canEdit } = routine;

  const keep = (next: Writing | null) => {
    if (next) unsaved.set(routine.id, next);
    else unsaved.delete(routine.id);
    setWriting(next);
  };
  const write = (at: number) => {
    setCursor(at);
    keep({ base: instruction, words: instruction });
  };

  if (writing && canEdit) {
    return (
      <WriteInstructions
        routine={routine}
        writing={writing}
        cursor={cursor}
        change={changes?.find(({ after }) => after?.instruction !== undefined)}
        onShowChange={onShowChange}
        onChange={(words) => keep({ ...writing, words })}
        onDone={(left) => {
          keep(null);
          requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
          if (left) toast("Your changes weren't saved", { action: { label: "Bring back", onClick: () => keep(writing) } });
        }}
      />
    );
  }

  const blocks = textBlocks(instruction);
  const marked = changedLines(changes ?? [], instruction);
  const changed = marked && `Changed ${atTime(marked.change.at, now)} by ${marked.change.by.text}`;
  return (
    <section aria-label="Instructions" className={cn("relative rounded-md", canEdit && "cursor-text has-[>button:focus-visible]:bg-accent")}>
      {canEdit ? (
        <button ref={button} type="button" className="sr-only" onClick={() => write(instruction.length)}>
          Edit the instructions
        </button>
      ) : null}
      <Tall most={MOST_LINES * LINE} label="the instructions">
        <div className="flex flex-col" onClick={canEdit ? (event) => !isTaken(event) && write(placeOf(event, blocks) ?? instruction.length) : undefined}>
          {blocks.map((block, index) => (
            <Line key={index} block={block} isFirst={index === 0} changed={marked && isIn(block, marked.lines) ? changed : null} />
          ))}
        </div>
      </Tall>
    </section>
  );
}

const isIn = ({ from, to }: TextBlock, lines: ReadonlySet<number>) => Array.from({ length: to - from + 1 }, (_, index) => from + index).some((line) => lines.has(line));

function Line({ block, isFirst, changed }: { block: TextBlock; isFirst: boolean; /** Who changed it last, and when. */ changed: string | null }) {
  const { pointed, onAsk } = usePart({ kind: "line", id: String(block.from), label: firstWords(block.text), text: block.text });
  return (
    <div data-line={block.from} className={cn(askable, "-mx-2 rounded-md px-2", !isFirst && (block.joined ? "mt-0.5" : "mt-2.5"), pointed && pointedRing)}>
      {changed ? <ChangedBar label={changed} className="absolute inset-y-0.5 -left-[7px]" /> : null}
      <div data-words style={block.indent ? { paddingInlineStart: `${Math.min(block.indent, 12) * 0.5}em` } : undefined}>
        <MentionMarkdown text={block.text} className={LETTERS} />
      </div>
      <AskButton onAsk={onAsk} className="top-px right-0 @min-[600px]/page:-right-8" />
    </div>
  );
}

/** On a link or a button of its own, or at the end of a selection: that click wasn't meant for writing. */
function isTaken({ target, currentTarget }: MouseEvent<HTMLElement>): boolean {
  if (!(target instanceof Element) || !currentTarget.contains(target) || target.closest("a, button, input")) return true;
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && currentTarget.contains(selection.anchorNode));
}

/** Where in the text someone clicked: at that letter, or at the end of that line where it isn't drawn as it is written. */
function placeOf({ target, clientX, clientY }: MouseEvent<HTMLElement>, blocks: readonly TextBlock[]): number | null {
  const line = (target as Element).closest<HTMLElement>("[data-line]");
  const block = line && blocks.find(({ from }) => String(from) === line.dataset.line);
  if (!block) return null;
  const words = line.querySelector<HTMLElement>("[data-words]");
  const letter = letterAt(clientX, clientY);
  if (words && letter && words.contains(letter.node)) {
    const before = document.createRange();
    before.setStart(words, 0);
    before.setEnd(letter.node, letter.offset);
    const place = placeInText(block.text, words.textContent, before.toString().length);
    if (place !== null) return block.start + place;
  }
  return block.start + block.text.length;
}

function letterAt(x: number, y: number): { node: Node; offset: number } | null {
  if ("caretPositionFromPoint" in document) {
    const caret = document.caretPositionFromPoint(x, y);
    return caret && { node: caret.offsetNode, offset: caret.offset };
  }
  // Safari's engine, which the Mac app draws with, knew only this one for long.
  const range = (document as { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

function WriteInstructions({
  routine,
  writing: { base, words },
  cursor,
  change,
  onShowChange,
  onChange,
  onDone,
}: {
  routine: Routine;
  writing: Writing;
  cursor: number | null;
  /** The last one that touched the instructions. */
  change: RoutineChange | undefined;
  onShowChange: (key: string) => void;
  onChange: (words: string) => void;
  /** Saved, or left as it was. With `true`: words of theirs were left out. */
  onDone: (left: boolean) => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const save = useSaveRoutine(routine.id);
  const now = useNow(60_000);
  const isChanged = words !== base;
  const theirs = routine.instruction;
  const goesTogether = mergedText(base, words, theirs) !== null;

  useLayoutEffect(() => {
    if (cursor === null) return;
    field.current?.focus({ preventScroll: true });
    field.current?.setSelectionRange(cursor, cursor);
  }, []);
  useLayoutEffect(() => (field.current ? growWithWords(field.current) : undefined), [words]);
  useEffect(() => {
    if (!isChanged) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isChanged]);

  const submit = () => {
    if (save.isPending || !words.trim()) return;
    if (!isChanged) return onDone(false);
    save.mutate(
      ({ instruction }) => {
        const both = mergedText(base, words, instruction);
        if (both === null && instruction !== theirs) throw new ChangedMeanwhile();
        return { instruction: both ?? words };
      },
      {
        onSuccess: () => onDone(false),
        // What they changed is on the page by now, and the note under the words says so.
        onError: (error) => {
          if (!(error instanceof ChangedMeanwhile)) toast.error("Couldn't save the instructions", { description: errorText(error) });
        },
      },
    );
  };

  return (
    <ShortcutScope className="flex flex-col">
      <textarea
        ref={field}
        dir="auto"
        aria-label="Instructions"
        value={words}
        maxLength={LIMITS.instruction}
        onChange={(event) => onChange(event.target.value)}
        className="-mx-3 -mt-2 field-sizing-content min-h-24 resize-none rounded-lg bg-muted px-3 py-2 text-md leading-[26px] text-foreground outline-none"
      />
      <div className="sticky bottom-0 z-10 flex min-w-0 flex-wrap items-center gap-2 bg-background py-2.5">
        <p role="status" className="min-w-40 flex-1 text-sm text-muted-foreground">
          {!words.trim() ? (
            "Say what to do each time."
          ) : theirs !== base ? (
            <>
              {meanwhileWords(goesTogether ? "other lines" : "same lines", change, now)}{" "}
              {change ? (
                <button type="button" onClick={() => onShowChange(change.key)} className="rounded-sm text-link outline-none hover:underline focus-visible:underline">
                  See it
                </button>
              ) : null}
            </>
          ) : words.length > LIMITS.instruction * 0.9 ? (
            `${words.length.toLocaleString("en-US")} of ${LIMITS.instruction.toLocaleString("en-US")} characters`
          ) : null}
        </p>
        <Button variant="ghost" shortcut="escape" disabled={save.isPending} onClick={() => onDone(isChanged)}>
          Cancel
        </Button>
        <Button shortcut="mod+enter" loading={save.isPending} disabled={!words.trim()} onClick={submit}>
          Save
        </Button>
      </div>
    </ShortcutScope>
  );
}
