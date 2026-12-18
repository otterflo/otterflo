import { memo, useMemo, type KeyboardEvent } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import type { TextHunk } from "../diff";

/*
 * Text files: an editor, and a read-only view with line numbers where an agent's lines carry a
 * 2px line in the agent blue at the left (no fill: a blue fill would read as selected text). File contents are shown as code, so they use the system monospace (docs/design.md, "Type").
 */

/** Editing text in place. ⌘S saves (Ctrl S elsewhere); Tab types a tab. */
export function TextEditor({
  value,
  onChange,
  onSave,
  readOnly = false,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  onSave?: () => void;
  readOnly?: boolean;
  label: string;
}) {
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      onSave?.();
      return;
    }
    if (event.key === "Tab" && !event.shiftKey && !event.metaKey && !event.ctrlKey && !readOnly) {
      event.preventDefault();
      const target = event.currentTarget;
      const { selectionStart, selectionEnd } = target;
      const next = `${value.slice(0, selectionStart)}\t${value.slice(selectionEnd)}`;
      onChange(next);
      requestAnimationFrame(() => target.setSelectionRange(selectionStart + 1, selectionStart + 1));
    }
  }

  return (
    <textarea
      aria-label={label}
      value={value}
      readOnly={readOnly}
      spellCheck={false}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      className="min-h-0 w-full flex-1 resize-none bg-background px-7 pt-2 pb-24 font-mono text-xs leading-5 text-foreground outline-none [tab-size:4] selection:bg-primary/25 dark:selection:bg-primary/60"
    />
  );
}

const MAX_LINES = 20_000;

/** Read-only text with line numbers. Lines in `hunks` are tinted; each hunk can be scrolled to. */
export const CodeView = memo(function CodeView({ text, hunks = [] }: { text: string; hunks?: readonly TextHunk[] }) {
  const lines = useMemo(() => text.split(/\r?\n/), [text]);
  const marks = useMemo(() => {
    const byLine = new Map<number, number>();
    hunks.forEach((hunk, index) => {
      for (let i = 0; i < Math.max(hunk.lines, 1); i++) if (!byLine.has(hunk.start + i)) byLine.set(hunk.start + i, index);
    });
    return byLine;
  }, [hunks]);
  const firstLineOf = useMemo(() => new Map(hunks.map((hunk, index) => [hunk.start, index])), [hunks]);
  const shown = lines.length > MAX_LINES ? lines.slice(0, MAX_LINES) : lines;
  const gutter = String(shown.length).length;

  return (
    <div className="min-h-0 flex-1 overflow-auto pt-2 pb-24 font-mono text-xs leading-5">
      {shown.map((line, index) => {
        const number = index + 1;
        const hunk = marks.get(number);
        const removedOnly = hunk !== undefined && hunks[hunk]!.lines === 0;
        return (
          <div
            key={index}
            data-hunk-index={firstLineOf.get(number)}
            className={cn(
              "flex min-w-fit scroll-my-12 border-l-2 border-transparent pr-4",
              hunk !== undefined && !removedOnly && "border-agent",
              removedOnly && "border-agent",
            )}
          >
            <span
              aria-hidden
              className="shrink-0 pr-4 pl-3 text-right text-muted-foreground/70 select-none"
              style={{ width: `${gutter + 3}ch` }}
            >
              {number}
            </span>
            <span className="whitespace-pre">{line || " "}</span>
          </div>
        );
      })}
      {lines.length > MAX_LINES ? (
        <div className="px-7 pt-3 font-sans text-xs text-muted-foreground">
          Showing the first {MAX_LINES.toLocaleString()} lines. Download the file to see the rest.
        </div>
      ) : null}
    </div>
  );
});
