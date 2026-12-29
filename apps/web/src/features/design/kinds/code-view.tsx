import { useEffect, useRef, useState } from "react";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Alert02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { FileIcon } from "@/features/files/file-icon";
import { TextEditor } from "@/features/files/editor/text-views";

/*
 * A kind design's Code view (contracts/design.md, "Kinds"): a tab for each of the kind's source
 * files, the text editor every text file uses, and under it the build's errors, each with its
 * file and line. Choosing an error opens its file with the cursor on its line.
 */

/** A build error as the runtimes answer it (contracts: `BuildError`). */
export interface BuildError {
  message: string;
  file?: string | null;
  line?: number;
  column?: number;
}

/** Where a line starts in `text` (1-based lines), and where it ends. */
export function lineRange(text: string, line: number): { start: number; end: number } {
  let start = 0;
  for (let at = 1; at < line; at += 1) {
    const next = text.indexOf("\n", start);
    if (next === -1) return { start: text.length, end: text.length };
    start = next + 1;
  }
  const end = text.indexOf("\n", start);
  return { start, end: end === -1 ? text.length : end };
}

/** "model.js:12:5", or what there is of it. */
export function errorPlace(error: BuildError): string | null {
  if (!error.file) return error.line ? `Line ${error.line}` : null;
  return [error.file, error.line, error.line && error.column ? error.column : null].filter((part) => part !== null && part !== undefined).join(":");
}

export function KindCodeView({
  files,
  texts,
  active,
  onActive,
  onChange,
  onSave,
  readOnly,
  errors,
  revealAt,
}: {
  /** The tabs, in order. */
  files: readonly string[];
  texts: Readonly<Record<string, string>>;
  active: string;
  onActive: (file: string) => void;
  onChange: (file: string, text: string) => void;
  /** ⌘S: save now. */
  onSave?: () => void;
  readOnly: boolean;
  errors: readonly BuildError[];
  /** A line to show from outside (a View's Open Code), once per `key`; its file is already `active`. */
  revealAt?: { key: number; line: number; column?: number } | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  // The line an error chosen asks for, once.
  const [reveal, setReveal] = useState<{ key: number; line: number; column?: number } | null>(null);
  useEffect(() => {
    if (revealAt) setReveal(revealAt);
  }, [revealAt?.key]);
  const pick = (error: BuildError) => {
    if (error.file && files.includes(error.file)) onActive(error.file);
    if (error.line) setReveal({ key: Date.now(), line: error.line, column: error.column });
  };

  // Select the line asked for once its file shows.
  useEffect(() => {
    if (!reveal) return;
    const area = box.current?.querySelector("textarea");
    if (!area) return;
    const { start, end } = lineRange(area.value, reveal.line);
    const at = Math.min(end, start + Math.max(0, (reveal.column ?? 1) - 1));
    area.focus();
    area.setSelectionRange(reveal.column ? at : start, reveal.column ? at : end);
    // Scroll the line into view: the editor's line is 20px.
    area.scrollTop = Math.max(0, (reveal.line - 4) * 20);
  }, [reveal?.key, active]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex shrink-0 overflow-x-auto px-4 py-2 [scrollbar-width:none]">
        <Segmented
          label="Source files"
          value={active}
          onChange={onActive}
          items={files.map((file) => {
            const isBroken = errors.some((error) => error.file === file);
            // The file with the error is the one with the red mark. Which line it is on, the list under the text says.
            return { value: file, label: file, icon: isBroken ? <span role="img" aria-label="Has errors" className="size-1.5 rounded-full bg-destructive" /> : <FileIcon name={file} className="size-3.5" /> };
          })}
        />
      </div>
      <div ref={box} className="flex min-h-0 flex-1 flex-col">
        <TextEditor key={active} label={active} value={texts[active] ?? ""} readOnly={readOnly} onChange={(text) => onChange(active, text)} onSave={onSave} />
      </div>
      {errors.length ? <ErrorList errors={errors} onPick={pick} /> : null}
    </div>
  );
}

function ErrorList({ errors, onPick }: { errors: readonly BuildError[]; onPick: (error: BuildError) => void }) {
  return (
    <div role="region" aria-label="Build errors" className="max-h-40 shrink-0 overflow-y-auto border-t border-border bg-muted py-1">
      <ul>
        {errors.map((error, index) => {
          const place = errorPlace(error);
          return (
            <li key={index}>
              <button
                type="button"
                onClick={() => onPick(error)}
                className={cn("flex w-full items-start gap-2 px-4 py-1 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent", !error.line && "cursor-default")}
              >
                <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-label="Error" className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                {place ? <span className="shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">{place}</span> : null}
                <span className="min-w-0 text-foreground">{error.message}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
