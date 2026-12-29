import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { growWithWords } from "@otterflo/ui/lib/grow-field";
import { cn } from "@otterflo/ui/lib/utils";
import { composing } from "@/lib/composing";
import { errorText } from "./api";
import { LIMITS } from "./form";
import type { Routine } from "./types";
import { useSaveRoutine } from "./use-save-routine";

/** Its name on its page. Its owner changes it where it stands: a click, the words, Enter or a click elsewhere. */
export function RoutineName({ routine, actions }: { routine: Routine; actions?: ReactNode }) {
  const save = useSaveRoutine(routine.id);
  const [words, setWords] = useState<string | null>(null);
  /** What is on its way to the server: it reads as done. */
  const [sent, setSent] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  const send = (name: string) => {
    setWords(null);
    setSent(name);
    save.mutate(() => ({ name }), {
      onSuccess: () => setSent(null),
      onError: () => {
        setSent(null);
        setWords(name);
      },
    });
  };
  const done = (next: string | null) => {
    const name = next?.replace(/\s+/g, " ").trim();
    if (name && name !== routine.name) send(name);
    else {
      save.reset();
      setWords(null);
    }
  };

  const name = sent ?? routine.name;
  return (
    <div className="flex flex-col gap-1.5">
      {/* One title for both, so that a click on a button beside the field still counts when it ends the typing. */}
      <PageTitle actions={actions} className={cn(words !== null && "[&_h1]:grow")}>
        {words !== null ? (
          <NameField
            words={words}
            // One that comes back because it couldn't be saved leaves the keyboard where it is.
            takesKeyboard={!save.isError}
            onChange={setWords}
            onDone={(next) => {
              done(next);
              // The keyboard stays with the name.
              requestAnimationFrame(() => button.current?.focus());
            }}
            onLeave={() => done(words)}
          />
        ) : routine.canEdit ? (
          <button ref={button} type="button" title="Rename" onClick={() => setWords(name)} className="-mx-1.5 cursor-text rounded-md px-1.5 text-start wrap-anywhere outline-none hover:bg-accent focus-visible:bg-accent">
            {name}
          </button>
        ) : (
          name
        )}
      </PageTitle>
      {words !== null && save.isError ? (
        <p role="alert" className="flex items-center gap-1 text-sm text-destructive">
          Not saved: {errorText(save.error)}
          <Button size="sm" variant="ghost" className="-my-1 text-destructive hover:text-destructive" onClick={() => done(words)}>
            Retry
          </Button>
        </p>
      ) : null}
    </div>
  );
}

/** The name as a field, in the same letters at the same place. */
function NameField({
  words,
  takesKeyboard,
  onChange,
  onDone,
  onLeave,
}: {
  words: string;
  takesKeyboard: boolean;
  onChange: (words: string) => void;
  /** Enter, or Escape with null. */
  onDone: (words: string | null) => void;
  onLeave: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const isOver = useRef(false);
  useLayoutEffect(() => {
    if (!takesKeyboard) return;
    field.current?.focus();
    field.current?.select();
  }, []);
  useLayoutEffect(() => (field.current ? growWithWords(field.current) : undefined), [words]);
  return (
    <textarea
      ref={field}
      rows={1}
      cols={Math.max(words.length, 1)}
      dir="auto"
      aria-label="Name"
      value={words}
      maxLength={LIMITS.name}
      onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/g, " "))}
      onKeyDown={(event) => {
        if (composing(event.nativeEvent) || (event.key !== "Enter" && event.key !== "Escape")) return;
        event.preventDefault();
        event.stopPropagation();
        isOver.current = true;
        onDone(event.key === "Enter" ? words : null);
      }}
      onBlur={() => {
        if (!isOver.current) onLeave();
      }}
      className="-mx-1.5 block field-sizing-content w-[calc(100%+12px)] resize-none rounded-md bg-accent px-1.5 text-[26px] leading-8 font-semibold tracking-[-0.02em] text-foreground outline-none"
    />
  );
}
