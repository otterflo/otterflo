import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { growWithWords } from "@otterflo/ui/lib/grow-field";
import { Add01Icon, HugeiconsIcon, MinusSignIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/*
 * What a routine's settings are written in: its name and its description as they stand on a page, a part
 * with its title, and a number.
 */

/** Words that stand on the page like its text, and are a field all the same: as high as they are, gray while someone is at them. */
export function PageWords({ value, onChange, className, ref, ...props }: Omit<ComponentProps<"textarea">, "value" | "onChange"> & { value: string; onChange: (value: string) => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => field.current!, []);
  useLayoutEffect(() => (field.current ? growWithWords(field.current) : undefined), [value]);
  return (
    <textarea
      ref={field}
      rows={1}
      dir="auto"
      value={value}
      // One line of words, however many it takes on the screen.
      onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/g, " "))}
      className={cn("-mx-1.5 block field-sizing-content w-[calc(100%+12px)] resize-none rounded-md px-1.5 text-foreground outline-none placeholder:text-muted-foreground hover:bg-accent focus-visible:bg-accent aria-invalid:bg-destructive/6", className)}
      {...props}
    />
  );
}

/** The letters of a page's title. */
export const TITLE_LETTERS = "text-[26px] leading-8 font-semibold tracking-[-0.02em]";

/** One part of the settings, with its name. */
export function FormPart({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <SectionTitle id={id} note={note}>
        {title}
      </SectionTitle>
      {children}
    </section>
  );
}

/** A whole number between two others: typed, or one more and one less. */
export function NumberField({ label, value, min, max, onChange, isWrong = false }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void; isWrong?: boolean }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText((now) => (inRange(now, min, max) === value ? now : String(value))), [value, min, max]);
  const type = (words: string) => {
    setText(words);
    // It counts as it is typed, so a shortcut that saves takes it along.
    const next = inRange(words, min, max);
    if (next !== null && next !== value) onChange(next);
  };
  const step = (by: number) => {
    const next = Math.min(max, Math.max(min, value + by));
    setText(String(next));
    if (next !== value) onChange(next);
  };
  return (
    <div role="group" aria-label={label} className={cn("flex h-8 shrink-0 items-center rounded-lg border bg-field p-[3px] focus-within:border-border-focus", isWrong ? "border-destructive" : "border-input")}>
      <StepButton label="One fewer" icon={MinusSignIcon} disabled={value <= min} onClick={() => step(-1)} />
      <input
        aria-label={label}
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={isWrong || undefined}
        value={text}
        onChange={(event) => type(event.target.value)}
        onBlur={() => setText(String(value))}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          step(event.key === "ArrowUp" ? 1 : -1);
        }}
        className="h-full w-11 bg-transparent text-center text-sm text-foreground tabular-nums outline-none"
      />
      <StepButton label="One more" icon={Add01Icon} disabled={value >= max} onClick={() => step(1)} />
    </div>
  );
}

function StepButton({ label, icon, disabled, onClick }: { label: string; icon: IconSvgElement; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-full w-6 items-center justify-center rounded-[5px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-40"
    >
      <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden className="size-3.5" />
    </button>
  );
}

/** What was typed as a number that is allowed, or null when it is none. */
function inRange(words: string, min: number, max: number): number | null {
  const digits = words.replace(/\D/g, "");
  return digits ? Math.min(max, Math.max(min, Number(digits))) : null;
}
