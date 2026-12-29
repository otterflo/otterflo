import { useRef } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { HugeiconsIcon, PencilEdit02Icon, ViewIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import type { FileKind } from "../file-kinds";
import type { BodyMode } from "./file-body";

/*
 * The two views of a file, named for its kind. The first is how the file opens; the second is its text.
 * Images, PDFs and files with no preview have none. A file has the other view in its ··· and a small
 * button while it is edited as text; a design has a switch in its row.
 */

export interface ViewOption {
  /** "rich": the page, task, table or canvas, or a text file read only; "source": its text, or the text editor. */
  value: BodyMode;
  label: string;
  icon?: IconSvgElement;
}

export interface ViewSwitchSpec {
  /** Names the switch for screen readers. */
  label: string;
  options: readonly [ViewOption, ViewOption];
  /** The key that flips it, shown in its tooltip. */
  shortcut?: string;
}

/** What a file shows as, for its switch. */
export type ViewKind = "page" | "task" | "sheet" | "design" | "text";

const twoViews = (label: string, rich: ViewOption["label"], source: ViewOption["label"], shortcut?: string): ViewSwitchSpec => ({
  label,
  options: [
    { value: "rich", label: rich },
    { value: "source", label: source },
  ],
  shortcut,
});

/**
 * The switch for a kind of file. Pages, tasks and designs flip with ⇧⌘M; a text file opens in
 * View, read only, and Edit turns the editor on.
 */
export function viewSwitchSpec(kind: ViewKind, fileKind?: FileKind): ViewSwitchSpec {
  switch (kind) {
    case "page":
      return twoViews("Page or Markdown", "Page", "Markdown", "shift+mod+m");
    case "task":
      return twoViews("Task or Markdown", "Task", "Markdown", "shift+mod+m");
    case "sheet": {
      const text = fileKind === "tsv" ? "TSV" : "CSV";
      return twoViews(`Table or ${text}`, "Table", text);
    }
    case "design":
      return twoViews("Design or HTML", "Design", "HTML", "shift+mod+m");
    case "text":
      return {
        label: "View or edit",
        options: [
          { value: "rich", label: "View", icon: ViewIcon },
          { value: "source", label: "Edit", icon: PencilEdit02Icon },
        ],
      };
  }
}

/** Which switch a file in the editor gets, by its kind; null for images, PDFs, XLSX and files with no preview. */
export function viewKindOf(kind: FileKind, { task = false }: { task?: boolean } = {}): ViewKind | null {
  if (kind === "markdown") return task ? "task" : "page";
  if (kind === "csv" || kind === "tsv") return "sheet";
  if (kind === "text") return "text";
  return null;
}

/** What the ··· calls the view that isn't shown: "Show as Markdown", "Show as a page". */
export function otherViewLabel(spec: ViewSwitchSpec, value: BodyMode): string {
  const [rich, source] = spec.options;
  return value === rich.value ? `Show as ${source.label}` : `Show as a ${rich.label.toLowerCase()}`;
}

/** Turns the text editor on, and off again. */
export function EditButton({ editing, onChange }: { editing: boolean; onChange: (value: BodyMode) => void }) {
  return (
    <Button size="sm" variant="outline" onClick={() => onChange(editing ? "rich" : "source")}>
      {editing ? "Done" : "Edit"}
    </Button>
  );
}

/** What the tooltip says the key does from where the switch is: "Show the Markdown", "Back to the page". */
export function switchHint(spec: ViewSwitchSpec, value: BodyMode): string {
  const [rich, source] = spec.options;
  return value === rich.value ? `Show the ${source.label}` : `Back to the ${rich.label.toLowerCase()}`;
}

/**
 * Flips a view with its key. The text that had the cursor goes with its view, and a key answers only from
 * inside its scope, so the scope takes the cursor: the same key brings the first view back.
 */
export function flipByKey(inside: Element | null, flip: () => void): void {
  const scope = inside?.closest<HTMLElement>("[data-shortcut-scope]");
  flip();
  if (!scope) return;
  if (!scope.hasAttribute("tabindex")) scope.tabIndex = -1;
  scope.focus({ preventScroll: true });
}

/**
 * The segmented switch, 24 high (the kit's segmented tabs). With `spec.shortcut`, the key flips it
 * inside the scope around (Home's panel, a page); `bindShortcut={false}` leaves the key to a view
 * that handles it itself (the design canvas) and only shows it in the tooltip.
 */
export function ViewSwitch({
  spec,
  value,
  onChange,
  bindShortcut = true,
}: {
  spec: ViewSwitchSpec;
  value: BodyMode;
  onChange: (value: BodyMode) => void;
  bindShortcut?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const flip = () => onChange(value === "rich" ? "source" : "rich");
  useShortcut(ref, bindShortcut ? spec.shortcut : undefined, () => flipByKey(ref.current, flip));
  const tabs = (
    <Tabs ref={ref} value={value} onValueChange={(next) => onChange(next as BodyMode)} className="gap-0">
      <TabsList size="sm" aria-label={spec.label}>
        {spec.options.map((option) => (
          <TabsTrigger key={option.value} value={option.value}>
            {option.icon ? <HugeiconsIcon icon={option.icon} strokeWidth={1.75} aria-hidden /> : null}
            {option.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
  if (!spec.shortcut) return tabs;
  return (
    <KeyTooltip keys={spec.shortcut} label={switchHint(spec, value)}>
      <span className="flex">{tabs}</span>
    </KeyTooltip>
  );
}
