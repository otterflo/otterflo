import { Suspense, useCallback, type RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Popover, PopoverClose, PopoverContent } from "@otterflo/ui/components/popover";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { lazyPart } from "@/lib/lazy-part";
import { filesStore } from "../files-store";
import type { FileBodyProps } from "./file-body";

/*
 * A Markdown file's page (Paper "Web app · Editing in place", W64–W66, W69d, W70a): the file
 * edited in place (./page). The bar's view switch shows it as Page or Markdown (⇧⌘M, First
 * Light, "File header (unified)"), and Doc keys in the bar's ··· opens the doc keys card. The raw
 * text ("source" mode) is the panel's plain text editor.
 */

// Loaded on first use: Tiptap stays out of the app's first bundle.
const PageEditor = lazyPart(() => import("./page/page-editor"));

export function MarkdownBody(props: FileBodyProps & { followed?: boolean }) {
  const { workspace } = useActiveWorkspace();
  const nodeId = props.node.id;
  // The panel's "edit" mode is the raw Markdown (see editor-panel.tsx, setBodyMode).
  const openSource = useCallback(() => filesStore(workspace.id).setMode(nodeId, "edit"), [workspace.id, nodeId]);
  return (
    <Suspense fallback={<PageLoading />}>
      <PageEditor {...props} onOpenSource={openSource} />
    </Suspense>
  );
}

function PageLoading() {
  return (
    <div className="flex flex-col gap-3 pt-9 pr-16 pl-18" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-6 w-56" />
      <Skeleton className="h-3 w-96 max-w-full" />
      <Skeleton className="h-3 w-80 max-w-full" />
    </div>
  );
}

const KEYS: ReadonlyArray<readonly [string, string[]]> = [
  ["Blocks", ["/"]],
  ["Link a file", ["@"]],
  ["Bold / italic", ["mod+b", "mod+i"]],
  ["Link", ["mod+k"]],
  ["Page or Markdown", ["shift+mod+m"]],
];

const LINE_STARTS: ReadonlyArray<readonly [string, string[]]> = [
  ["Heading 1 / 2 / 3", ["# ␣", "## ␣", "### ␣"]],
  ["Bulleted list", ["- ␣"]],
  ["Numbered list", ["1. ␣"]],
  ["To-do", ["[] ␣"]],
  ["Quote", ["> ␣"]],
  ["Code block", ["```"]],
  ["Divider", ["---"]],
];

const chipClassName = "h-5 min-w-5 rounded-[5px] bg-background px-1.25 text-foreground shadow-[0_1px_0_var(--border)]";

function KeyRow({ label, keys, typed }: { label: string; keys: readonly string[]; typed?: boolean }) {
  return (
    <div className="flex h-7.5 shrink-0 items-center gap-1 px-2">
      <span className="flex-1 text-sm text-foreground">{label}</span>
      {keys.map((key, index) => (
        <span key={key} className="flex items-center gap-1">
          {index > 0 && !typed ? <span className="text-xs text-muted-foreground">/</span> : null}
          {typed || key.length === 1 ? <Kbd className={chipClassName}>{key}</Kbd> : <Kbd className={chipClassName} keys={key} />}
        </span>
      ))}
    </div>
  );
}

/** W69d: the doc's keys, from Doc keys in the bar's ···, under that button. */
export function DocKeysCard({ open, onOpenChange, anchor }: { open: boolean; onOpenChange: (open: boolean) => void; anchor: RefObject<HTMLElement | null> }) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverContent anchor={anchor} align="end" className="w-75 rounded-lg p-1 pt-1 pb-2">
        <div className="flex h-8 shrink-0 items-center gap-2 pr-0.5 pl-2">
          <span className="flex-1 text-sm font-semibold text-foreground">Doc keys</span>
          <PopoverClose render={<Button variant="ghost" size="icon-sm" aria-label="Close" />}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
          </PopoverClose>
        </div>
        <div className="flex flex-col border-b border-border pb-1">
          {KEYS.map(([label, keys]) => (
            <KeyRow key={label} label={label} keys={keys} />
          ))}
        </div>
        <div className="flex flex-col pt-1">
          <div className="flex h-6.5 shrink-0 items-center pl-2 text-xs font-medium text-muted-foreground">Type at the start of a line</div>
          {LINE_STARTS.map(([label, keys]) => (
            <KeyRow key={label} label={label} keys={keys} typed />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
