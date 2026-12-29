import { memo, useMemo, type KeyboardEvent, type Ref } from "react";
import { ChangedBar } from "@otterflo/ui/components/changed-bar";
import type { TextHunk } from "../diff";

/*
 * Text files: an editor, and a read-only view with line numbers, where a bar stands beside the lines
 * that changed last. File contents are shown as code, so they use the system monospace
 * (docs/design.md, "Type").
 */

/** Editing text in place. ⌘S saves (Ctrl S elsewhere); Tab types a tab. */
export function TextEditor({
  value,
  onChange,
  onSave,
  readOnly = false,
  label,
  ref,
}: {
  value: string;
  onChange: (value: string) => void;
  onSave?: () => void;
  readOnly?: boolean;
  label: string;
  ref?: Ref<HTMLTextAreaElement>;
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
      ref={ref}
      aria-label={label}
      value={value}
      readOnly={readOnly}
      spellCheck={false}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      className="min-h-0 w-full flex-1 resize-none bg-background px-7 pt-2 pb-24 font-mono text-code text-foreground outline-none [tab-size:4] selection:bg-primary/18"
    />
  );
}

const MAX_LINES = 20_000;

/** Read-only text with line numbers. `change` is what changed last in it; each stretch can be scrolled to. */
export const CodeView = memo(function CodeView({ text, change = null }: { text: string; change?: { hunks: readonly TextHunk[]; label: string } | null }) {
  const lines = useMemo(() => text.split(/\r?\n/), [text]);
  const stretches = useMemo(() => new Map(change?.hunks.map((hunk, index) => [hunk.start, { index, lines: Math.max(hunk.lines, 1) }])), [change]);
  const shown = lines.length > MAX_LINES ? lines.slice(0, MAX_LINES) : lines;
  const gutter = String(shown.length).length;

  return (
    <div className="min-h-0 flex-1 overflow-auto pt-2 pb-24 font-mono text-code">
      {shown.map((line, index) => {
        const number = index + 1;
        const stretch = stretches.get(number);
        return (
          <div key={index} data-hunk-index={stretch?.index} className="relative flex min-w-fit scroll-my-12 pr-4 pl-0.5">
            {stretch && change ? <ChangedBar label={change.label} className="absolute top-px left-1.5" style={{ height: `calc(${stretch.lines}lh - 2px)` }} /> : null}
            <span
              aria-hidden
              className="shrink-0 pr-4 pl-3 text-right text-line-number select-none"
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
