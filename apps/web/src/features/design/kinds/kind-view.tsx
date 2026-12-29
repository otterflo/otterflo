import { Suspense, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@otterflo/ui/components/alert";
import { Button } from "@otterflo/ui/components/button";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Spinner } from "@otterflo/ui/components/spinner";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { HugeiconsIcon, InformationCircleIcon, SourceCodeIcon } from "@otterflo/ui/lib/icons";
import { authorLabel } from "@/lib/storage/authors";
import { FileBarControls, NARROW_BAR, SaveStatus } from "@/features/files/editor/file-bar";
import { KindCodeView } from "./code-view";
import type { KindFilesState, KindSaveState } from "./kind-files";
import { CODE_VIEW, viewsOf, type DesignKind, type KindDesign, type KindPicked, type KindRunner, type KindViewOption } from "./registry";
import { KindShareButton } from "./share-button";
import { useBuildErrors } from "./use-build-errors";

/*
 * A CAD model or circuit board, open (contracts/design.md, "Kinds"): the row every file has, with the
 * kind's views and Code in its switch, Share, the time that opens its history, and ···; under it the
 * kind's View, or the Code view. One change of its history lies over them, so they stay as they were. A kind this build doesn't know shows a line saying so, and its Code view.
 */

/** The flip between the first view and Code, as pages and designs flip with it. */
export const KIND_SWITCH_SHORTCUT = "shift+mod+m";

/** Where each open design was left, for this page's life: the view comes back when it opens again. */
const remembered = new Map<string, string>();

export interface KindViewFrameProps {
  /** The registered kind; null for a kind this build doesn't know (or hasn't wired). */
  kind: DesignKind | null;
  /** What design.json says, for the line about a kind this build doesn't know. */
  kindName: string;
  design: KindDesign;
  runner: KindRunner;
  canEdit: boolean;
  saveState: KindSaveState;
  conflict: KindFilesState["conflict"];
  onRetry?: () => void;
  onShowTheirs: (file: string) => void;
  onKeepMine: (file: string) => void;
  /** The Code view's edit (autosaves after a pause). */
  onSet: (file: string, text: string) => void;
  /** A View's write (saves soon). */
  write: (file: string, text: string) => Promise<void>;
  /** ⌘S in the Code view. */
  onSaveNow?: () => void;
  /** Makes a file of it, in the format picked. */
  onExport?: (format: string) => Promise<void>;
  /** The address and who can open it, in Share. */
  shareLink?: (close: () => void) => ReactNode;
  /** When it changed last, which opens its history. */
  time?: ReactNode;
  /** One change of its history, in the place of the view, and what Escape does then. */
  history?: { page: ReactNode; close: () => void };
  /** What is picked in the view. */
  onPicked?: (picked: KindPicked | null) => void;
  /** The bar: the design's place, with `trailing` (the controls) at its end. */
  renderBar: (trailing: ReactNode) => ReactNode;
  presence?: ReactNode;
  /** ···. */
  more: ReactNode;
  /** The view to open on (the gallery's); else where it was left, else the kind's first. */
  initialView?: string;
}

export function KindViewFrame(props: KindViewFrameProps) {
  const { kind, design, runner, canEdit } = props;
  const views = useMemo(() => viewsOf(kind), [kind]);
  const [view, setViewState] = useState(() => {
    const wanted = props.initialView ?? remembered.get(design.nodeId);
    return views.some((each) => each.id === wanted) ? wanted! : views[0]!.id;
  });
  const setView = (next: string) => {
    remembered.set(design.nodeId, next);
    setViewState(next);
  };
  const shown = views.some((each) => each.id === view) ? view : views[0]!.id;
  const coding = shown === CODE_VIEW || !kind;

  // Beside a chat (the 500px panel) the View is narrow.
  const root = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => setNarrow(element.clientWidth < NARROW_BAR);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The Code view's tabs: the kind's sources; for an unknown kind, every text file, design.json last.
  const codeFiles = useMemo(() => {
    if (kind) return kind.sourceFiles;
    const names = Object.keys(design.files).sort((a, b) => (a === "design.json" ? 1 : b === "design.json" ? -1 : a.localeCompare(b)));
    return names.length ? names : ["design.json"];
  }, [kind, design.files]);
  const [codeFile, setCodeFile] = useState(codeFiles[0]!);
  const [revealAt, setRevealAt] = useState<{ key: number; line: number; column?: number } | null>(null);
  // A View's Open Code: to Code, on the file and line it names.
  const openView = (next: string, at?: { file: string; line?: number; column?: number }) => {
    setView(next);
    if (next !== CODE_VIEW || !at) return;
    if (codeFiles.includes(at.file)) setCodeFile(at.file);
    if (at.line) setRevealAt({ key: Date.now(), line: at.line, column: at.column });
  };
  const activeFile = codeFiles.includes(codeFile) ? codeFile : codeFiles[0]!;
  const texts = useMemo(() => Object.fromEntries(Object.entries(design.files).map(([name, file]) => [name, file.text])), [design.files]);
  const build = useBuildErrors(runner, design.files, kind?.sourceFiles ?? [], coding && Boolean(kind));

  return (
    <div
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || !props.history?.page) return;
        event.preventDefault();
        props.history.close();
      }}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {props.renderBar(
        <FileBarControls
          presence={props.presence}
          saved={canEdit ? <SaveStatus status={props.saveState} onRetry={props.saveState === "unsaved" && !props.conflict ? props.onRetry : undefined} /> : null}
          viewSwitch={views.length > 1 && !props.history?.page ? <KindViewSwitch views={views} value={shown} onChange={setView} /> : null}
          action={kind ? <KindShareButton formats={kind.exportFormats} link={props.shareLink} onExport={props.onExport} /> : null}
          time={props.time}
          more={props.more}
        />,
      )}
      {props.conflict ? (
        <div className="px-4 pt-2 pb-2">
          <Alert variant="warning" className="pr-56">
            <AlertTitle>
              {props.conflict.by ? authorLabel(props.conflict.by) : "Someone"} saved a newer {props.conflict.name}
            </AlertTitle>
            <AlertDescription>Your changes to it aren't saved.</AlertDescription>
            <AlertAction className="flex gap-1.5">
              <Button size="sm" variant="outline" onClick={() => props.onShowTheirs(props.conflict!.name)}>
                Show theirs
              </Button>
              <Button size="sm" variant="outline" onClick={() => props.onKeepMine(props.conflict!.name)}>
                Keep mine
              </Button>
            </AlertAction>
          </Alert>
        </div>
      ) : null}
      {kind ? null : (
        <div className="px-4 pt-2 pb-2">
          <Alert>
            <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden />
            <AlertTitle>This design needs a newer version of Otterflo</AlertTitle>
            <AlertDescription>It is a “{props.kindName}” design. Its files are below.</AlertDescription>
          </Alert>
        </div>
      )}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {props.history?.page ? <div className="absolute inset-0 z-30 flex flex-col bg-background">{props.history.page}</div> : null}
        <div inert={Boolean(props.history?.page)} className="@container/kind relative flex min-h-0 min-w-0 flex-1 flex-col border-t border-border">
          {coding ? (
            <KindCodeView
              files={codeFiles}
              texts={texts}
              active={activeFile}
              onActive={setCodeFile}
              onChange={props.onSet}
              onSave={props.onSaveNow}
              readOnly={!canEdit}
              errors={build.errors}
              revealAt={revealAt}
            />
          ) : (
            <Suspense fallback={<Opening />}>
              <kind.View design={design} view={shown} runner={runner} write={props.write} canEdit={canEdit} narrow={narrow} openView={openView} onPicked={props.onPicked} />
            </Suspense>
          )}
        </div>
      </div>
    </div>
  );
}

/** While the kind's View is fetched, the first time one opens. */
function Opening() {
  return (
    <div role="status" className="flex flex-1 items-center justify-center bg-canvas text-muted-foreground">
      <Spinner variant="current" className="size-4" aria-hidden />
      <span className="sr-only">Opening</span>
    </div>
  );
}

/** The view switch: the kind's views, then Code; icons alone where the row has no room. ⇧⌘M flips to Code and back. */
export function KindViewSwitch({ views, value, onChange }: { views: readonly KindViewOption[]; value: string; onChange: (view: string) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const first = views[0]!.id;
  const [last, setLast] = useState(first);
  const pick = (next: string) => {
    if (next !== CODE_VIEW) setLast(next);
    onChange(next);
  };
  useShortcut(ref, KIND_SWITCH_SHORTCUT, () => pick(value === CODE_VIEW ? last : CODE_VIEW));
  const back = views.find((each) => each.id === last)?.label ?? views[0]!.label;
  return (
    <KeyTooltip keys={KIND_SWITCH_SHORTCUT} label={value === CODE_VIEW ? `Back to the ${back.toLowerCase()}` : "Show the code"}>
      <span ref={ref} className="flex">
        <Segmented label="View" value={value} onChange={pick} items={views.map(({ id, label, icon }) => ({ value: id, label, icon: id === CODE_VIEW ? SourceCodeIcon : icon }))} />
      </span>
    </KeyTooltip>
  );
}
