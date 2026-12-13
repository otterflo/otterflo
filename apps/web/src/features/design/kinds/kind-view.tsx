import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@otterflo/ui/components/alert";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { KeyTooltip, Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { ArrowDown01Icon, ArrowUpRight01Icon, Download04Icon, HugeiconsIcon, InformationCircleIcon, SourceCodeIcon } from "@otterflo/ui/lib/icons";
import { toast } from "@otterflo/ui/components/sonner";
import { authorLabel } from "@/lib/storage/authors";
import { FileBarControls, NARROW_BAR, SaveStatus, useNarrowBar } from "@/features/files/editor/file-bar";
import type { FileMenuEntry } from "@/features/files/editor/file-menu";
import { KindCodeView } from "./code-view";
import type { KindFilesState, KindSaveState } from "./kind-files";
import { CODE_VIEW, viewsOf, type DesignKind, type KindDesign, type KindRunner, type KindViewOption } from "./registry";
import { useBuildErrors } from "./use-build-errors";

/*
 * A CAD model or circuit board, open (contracts/design.md, "Kinds"; First Light, "File header
 * (unified)"): the bar every file has, with the kind's views and Code in its switch, Export as
 * its one action, Ask about this file and ···; under it the kind's View, or the Code view. A kind
 * this build doesn't know shows a line saying so, and its Code view.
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
  /** Export, with the format picked (null without formats). */
  onExport?: (format: string | null) => Promise<void>;
  /** The bar: the design's place, with `trailing` (the controls) at its end. */
  renderBar: (trailing: ReactNode) => ReactNode;
  presence?: ReactNode;
  ask: ReactNode;
  /** ··· with the kind's own items first. */
  more: (extra: FileMenuEntry[][]) => ReactNode;
  /** In Files: Open in Design, in ···. */
  onOpenInDesign?: () => void;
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

  const extra: FileMenuEntry[][] = props.onOpenInDesign ? [[{ id: "open-in-design", label: "Open in Design", icon: ArrowUpRight01Icon, onSelect: props.onOpenInDesign }]] : [];

  return (
    <div ref={root} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {props.renderBar(
        <FileBarControls
          presence={props.presence}
          saved={canEdit ? <SaveStatus status={props.saveState} onRetry={props.saveState === "unsaved" && !props.conflict ? props.onRetry : undefined} /> : null}
          viewSwitch={views.length > 1 ? <KindViewSwitch views={views} value={shown} onChange={setView} /> : null}
          action={kind ? <KindExportButton label={kind.exportLabel} formats={kind.exportFormats} onExport={props.onExport} /> : null}
          ask={props.ask}
          more={props.more(extra)}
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
      <div className="@container/kind relative flex min-h-0 min-w-0 flex-1 flex-col border-t border-border">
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
          <kind.View design={design} view={shown} runner={runner} write={props.write} canEdit={canEdit} narrow={narrow} openView={openView} />
        )}
      </div>
    </div>
  );
}

/** The view switch: the kind's views, then Code, as the kit's 24px segmented tabs. ⇧⌘M flips to Code and back. */
export function KindViewSwitch({ views, value, onChange }: { views: readonly KindViewOption[]; value: string; onChange: (view: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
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
      <span className="flex">
        <Tabs ref={ref} value={value} onValueChange={(next) => pick(String(next))} className="gap-0">
          <TabsList size="sm" aria-label="View">
            {views.map((each) => (
              <TabsTrigger key={each.id} value={each.id}>
                {each.id === CODE_VIEW ? <HugeiconsIcon icon={SourceCodeIcon} strokeWidth={1.75} aria-hidden /> : each.icon ? <HugeiconsIcon icon={each.icon} strokeWidth={1.75} aria-hidden /> : null}
                {/* Narrow, a view with an icon shows the icon alone (the tooltip and screen readers keep its name). */}
                <span className={each.id === CODE_VIEW || each.icon ? "@max-[640px]:sr-only" : undefined}>{each.label}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </span>
    </KeyTooltip>
  );
}

/**
 * Export, the kind's one action: a quiet 24px button (a menu of formats when the kind has them);
 * in a narrow bar, its icon alone, named in a tooltip.
 */
export function KindExportButton({ label, formats, onExport }: { label: string; formats?: { id: string; label: string }[]; onExport?: (format: string | null) => Promise<void> }) {
  const narrow = useNarrowBar();
  const [busy, setBusy] = useState(false);
  const go = async (format: string | null) => {
    if (!onExport || busy) return;
    setBusy(true);
    try {
      await onExport(format);
    } catch (error) {
      toast.error(`Couldn't ${label.toLowerCase()}`, { description: error instanceof Error ? error.message : "Try again." });
    } finally {
      setBusy(false);
    }
  };
  const face = (
    <>
      <HugeiconsIcon icon={Download04Icon} strokeWidth={1.75} data-icon="inline-start" />
      <span className="@max-[640px]:sr-only">{label}</span>
      {formats?.length ? <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" className="@max-[640px]:hidden" /> : null}
    </>
  );
  const buttonClass = "@max-[640px]:size-6 @max-[640px]:px-0!";
  if (formats?.length) {
    return (
      <DropdownMenu>
        <Tooltip disabled={!narrow}>
          <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="secondary" size="sm" loading={busy} disabled={!onExport} className={buttonClass} />} />}>{face}</TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-44">
          {formats.map((format) => (
            <DropdownMenuItem key={format.id} onClick={() => void go(format.id)}>
              {format.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  return (
    <Tooltip disabled={!narrow}>
      <TooltipTrigger render={<Button variant="secondary" size="sm" loading={busy} disabled={!onExport} onClick={() => void go(null)} className={buttonClass} />}>{face}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
