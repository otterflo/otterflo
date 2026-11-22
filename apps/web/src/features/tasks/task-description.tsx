import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Alert02Icon, HugeiconsIcon, PencilEdit02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { toggleChecklistLine } from "./text-helpers";

/*
 * A task's description (W16): Markdown at 13/20, its checklist as real checkboxes that save
 * when ticked, and Markdown editing in place (⌘↵ saves, Esc cancels).
 */

/** How a save went: a stale version (someone changed the task first) is a conflict. */
export type SaveResult = "saved" | "conflict" | "failed";

interface DescriptionProps {
  text: string;
  /** The task version on screen: an edit is based on the version it started from. */
  version: number;
  /** Saves a new description, based on `baseVersion`. */
  onSave: (text: string, baseVersion: number) => Promise<SaveResult>;
  readOnly?: boolean;
}

export function TaskDescription({ text, version, onSave, readOnly = false }: DescriptionProps) {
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
    if (result === "saved") {
      setConflict(false);
      setEditing(false);
    } else if (result === "conflict") {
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
      <DescriptionMarkdown
        text={text}
        onToggle={readOnly ? undefined : (line) => void onSave(toggleChecklistLine(text, line), version)}
      />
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

interface MdNode {
  position?: { start: { line: number } };
}

/** Markdown at the task page's reading size, with checklists the person can tick. */
const DescriptionMarkdown = memo(function DescriptionMarkdown({
  text,
  onToggle,
}: {
  text: string;
  onToggle?: (line: number) => void;
}) {
  const components: Components = {
    p: ({ node: _node, className, ...props }) => <p className={cn("text-sm leading-5", className)} {...props} />,
    h1: ({ node: _node, className, ...props }) => <h2 className={cn("pt-1 text-md font-semibold", className)} {...props} />,
    h2: ({ node: _node, className, ...props }) => <h3 className={cn("pt-1 text-md font-semibold", className)} {...props} />,
    h3: ({ node: _node, className, ...props }) => <h4 className={cn("text-sm font-semibold", className)} {...props} />,
    a: ({ node: _node, className, ...props }) => (
      <a className={cn("text-link underline-offset-4 hover:underline", className)} target="_blank" rel="noreferrer" {...props} />
    ),
    ul: ({ node: _node, className, ...props }) => (
      <ul
        className={cn(
          "flex flex-col gap-1 [&.contains-task-list]:gap-0.5 [&_ul]:pt-1 [&_ul]:pl-5",
          className,
        )}
        {...props}
      />
    ),
    ol: ({ node: _node, className, ...props }) => (
      <ol className={cn("flex list-decimal flex-col gap-1 pl-5 marker:text-muted-foreground", className)} {...props} />
    ),
    li: ({ node, className, children, ...props }) => {
      const taskItem = className?.includes("task-list-item");
      if (!taskItem) {
        return (
          <li
            className={cn(
              "relative text-sm leading-5 [ul>&]:pl-[18px] [ul>&]:before:absolute [ul>&]:before:left-0 [ul>&]:before:text-muted-foreground [ul>&]:before:content-['•']",
              className,
            )}
            {...props}
          >
            {children}
          </li>
        );
      }
      const line = (node as MdNode | undefined)?.position?.start.line;
      return (
        <li className="flex min-h-[26px] items-center gap-2 text-sm" {...props}>
          {Array.isArray(children)
            ? children.map((child, index) => <ChecklistPart key={index} child={child} line={line} onToggle={onToggle} />)
            : children}
        </li>
      );
    },
    input: () => null,
    code: ({ node: _node, className, ...props }) => (
      <code className={cn("rounded-[4px] bg-muted px-1 py-px font-mono text-[12px]", className)} {...props} />
    ),
    pre: ({ node: _node, className, ...props }) => (
      <pre className={cn("overflow-x-auto rounded-md border border-border bg-muted px-3 py-2.5 font-mono text-xs leading-5", className)} {...props} />
    ),
    blockquote: ({ node: _node, className, ...props }) => (
      <blockquote className={cn("border-l-2 border-border pl-3 text-muted-foreground", className)} {...props} />
    ),
  };
  return (
    <article className="flex max-w-[600px] flex-col gap-2.5 text-sm leading-5 text-foreground">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </article>
  );
});

/** The pieces of a checklist item: its checkbox becomes the kit checkbox. */
function ChecklistPart({ child, line, onToggle }: { child: unknown; line: number | undefined; onToggle?: (line: number) => void }) {
  if (child && typeof child === "object" && "props" in child) {
    const props = (child as { props: { type?: string; checked?: boolean; node?: { tagName?: string } } }).props;
    if (props.type === "checkbox" || props.node?.tagName === "input") {
      return (
        <Checkbox
          checked={Boolean(props.checked)}
          disabled={!onToggle || line === undefined}
          aria-label="Done"
          className="size-3.5 rounded-[4px]"
          onCheckedChange={() => line !== undefined && onToggle?.(line)}
        />
      );
    }
  }
  return <>{child as ReactNode}</>;
}
