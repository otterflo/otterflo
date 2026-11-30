import { useEffect, useRef, useState } from "react";
import { TextEditor } from "@/features/files/editor/text-views";
import type { CanvasArtboard } from "./extensions";

/*
 * The HTML view (⇧⌘M, W105): the artboard's HTML in the file editor's text view. What is typed
 * saves like any edit, sanitized first, so script and outside URLs never reach the file.
 */

const SAVE_MS = 800;

export function HtmlView({ artboard, readOnly, onChange }: { artboard: CanvasArtboard | null; readOnly: boolean; onChange: (artboard: string, html: string) => void }) {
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

  if (!artboard) {
    return <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">No artboard yet.</div>;
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border px-7 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{artboard.tree.name ?? "Artboard"}</span>
        <span className="font-mono">artboards/{artboard.id}.html</span>
      </div>
      <TextEditor
        label={`HTML of ${artboard.tree.name ?? "the artboard"}`}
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
