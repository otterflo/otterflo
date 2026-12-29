import { useEffect, useRef, useState } from "react";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { TextEditor } from "@/features/files/editor/text-views";
import type { CanvasArtboard } from "./extensions";

/*
 * An artboard as its HTML (⇧⌘M), in the file editor's text view. What is typed saves like any edit,
 * cleaned first, so a script or an outside address never reaches the file. The strip under it picks
 * another artboard.
 */

const SAVE_MS = 800;

export function HtmlView({
  artboard,
  file,
  readOnly,
  onChange,
}: {
  artboard: CanvasArtboard | null;
  /** The name of its file, as the design's folder has it. */
  file: string | null;
  readOnly: boolean;
  onChange: (artboard: string, html: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<{ id: string; html: string } | null>(null);

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current) onChange(pending.current.id, pending.current.html);
    pending.current = null;
  };

  // A new artboard, or leaving the view, saves what was typed.
  useEffect(() => {
    setDraft(null);
    return flush;
  }, [artboard?.id]);

  if (!artboard) return null;
  const name = artboard.tree.name ?? "Artboard";
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-7 text-sm">
        <span {...CUT} onPointerEnter={showCutText} className="min-w-0 truncate font-medium text-foreground">
          {name}
        </span>
        {file ? (
          <span {...CUT} onPointerEnter={showCutText} className="min-w-0 truncate text-muted-foreground">
            {file}
          </span>
        ) : null}
      </div>
      <TextEditor
        label={`HTML of ${name}`}
        value={draft ?? artboard.html}
        readOnly={readOnly}
        onSave={flush}
        onChange={(next) => {
          setDraft(next);
          pending.current = { id: artboard.id, html: next };
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(flush, SAVE_MS);
        }}
      />
    </div>
  );
}
