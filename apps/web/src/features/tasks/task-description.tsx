import { useEffect, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Alert02Icon, HugeiconsIcon, PencilEdit02Icon } from "@otterflo/ui/lib/icons";
import { Markdown } from "@/lib/markdown";
import { toggleChecklistLine } from "./text-helpers";

/*
 * A task's description (W16): Markdown at 13/20 through the app's safe renderer (lib/markdown),
 * its checklist as real checkboxes that save when ticked, and Markdown editing in place (⌘↵
 * saves, Esc cancels).
 */

/** How a save went: saved as a new version, stale (someone changed the task first), or failed. */
export type SaveResult = { status: "saved"; version: number } | { status: "conflict" | "failed" };

interface DescriptionProps {
  text: string;
  /** The task version on screen: an edit is based on the version it started from. */
  version: number;
  /** Saves a new description, based on `baseVersion`. */
  onSave: (text: string, baseVersion: number) => Promise<SaveResult>;
  readOnly?: boolean;
}

/**
 * Ticks in the checklist: a box changes at once, then saves. Saves go one at a time, the next
 * based on the version the last one made, so quick ticks don't collide; ticks made meanwhile go
 * out together. A save that fails or meets someone else's change puts the task's text back.
 */
function useChecklistTicks(text: string, version: number, onSave: DescriptionProps["onSave"]) {
  const [ticked, setTicked] = useState<string | null>(null);
  const tickedRef = useRef<string | null>(null);
  const saving = useRef(false);

  const show = (value: string | null) => {
    tickedRef.current = value;
    setTicked(value);
  };

  // The task moved on (the ticks were saved, or someone changed it): its own text shows again.
  useEffect(() => {
    if (!saving.current && tickedRef.current !== null) show(null);
  }, [text, version]);

  async function flush(base: number) {
    saving.current = true;
    let from = base;
    while (tickedRef.current !== null) {
      const sending = tickedRef.current;
      const result = await onSave(sending, from);
      if (result.status !== "saved") {
        show(null);
        break;
      }
      from = result.version;
      if (tickedRef.current === sending) break;
    }
    saving.current = false;
  }

  function toggle(line: number) {
    const current = tickedRef.current ?? text;
    const next = toggleChecklistLine(current, line);
    if (next === current) return;
    show(next);
    if (!saving.current) void flush(version);
  }

  return { shown: ticked ?? text, toggle };
}

export function TaskDescription({ text, version, onSave, readOnly = false }: DescriptionProps) {
  const ticks = useChecklistTicks(text, version, onSave);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const [saving, setSaving] = useState(false);
  // The version the edit started from; after a conflict, the current one (a second save replaces theirs).
  const [base, setBase] = useState<number | "current">(version);
  const [conflict, setConflict] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  const startEditing = () => {
    setBase(version);
    setConflict(false);
    setEditing(true);
  };
  const stopEditing = () => {
    setDraft(text);
    setConflict(false);
    setEditing(false);
  };

  useEffect(() => {
    if (!editing) setDraft(text);
  }, [text, editing]);

  useEffect(() => {
    if (!editing) return;
    const element = area.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [editing]);

  async function save() {
    if (draft === text && !conflict) {
      setEditing(false);
      return;
    }
    setSaving(true);
    const result = await onSave(draft, base === "current" ? version : base);
    setSaving(false);
    if (result.status === "saved") {
      setConflict(false);
      setEditing(false);
    } else if (result.status === "conflict") {
      setConflict(true);
      setBase("current");
    }
  }

  if (editing) {
    return (
      <ShortcutScope className="flex flex-col gap-2">
        <textarea
          ref={area}
          aria-label="Description, in Markdown"
          value={draft}
          spellCheck
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              stopEditing();
            }
          }}
          placeholder="What should be done? Markdown works: - [ ] makes a checklist."
          className="field-sizing-content min-h-[140px] w-full resize-none rounded-lg border border-input bg-field px-3 py-2.5 font-mono text-[13px] leading-5 text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-border-focus"
        />
        {conflict ? (
          <p role="alert" className="flex items-start gap-1.5 text-xs text-warning">
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="mt-px size-3 shrink-0" />
            Someone changed this task while you edited. Save again to replace their description with yours, or cancel to see theirs.
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-1.5">
          <span className="mr-auto text-xs text-muted-foreground">Markdown</span>
          <Button variant="outline" shortcut="escape" onClick={stopEditing}>
            Cancel
          </Button>
          <Button shortcut="mod+enter" loading={saving} onClick={() => void save()}>
            {conflict ? "Save mine" : "Save"}
          </Button>
        </div>
      </ShortcutScope>
    );
  }

  if (!text.trim()) {
    return readOnly ? null : (
      <button
        type="button"
        onClick={startEditing}
        className="flex h-8 w-fit items-center gap-1.5 rounded-md text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:text-foreground"
      >
        <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.5} aria-hidden className="size-4" />
        Add a description
      </button>
    );
  }

  return (
    <div className="group/description relative">
      <Markdown text={ticks.shown} onToggleTask={readOnly ? undefined : ticks.toggle} className="max-w-[600px]" />
      {readOnly ? null : (
        <Button
          variant="ghost"
          size="sm"
          className="absolute -top-1 -right-2 opacity-0 transition-opacity group-hover/description:opacity-100 focus-visible:opacity-100"
          onClick={startEditing}
        >
          <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.75} data-icon="inline-start" />
          Edit
        </Button>
      )}
    </div>
  );
}
