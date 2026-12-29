import { useMemo, useRef, useState, type ReactNode } from "react";
import { designDisplayName } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { RadioCard, RadioGroup } from "@otterflo/ui/components/radio-group";
import { Segmented } from "@otterflo/ui/components/segmented";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowDown01Icon,
  ArrowRight02Icon,
  Camera01Icon,
  DocumentAttachmentIcon,
  Download04Icon,
  HugeiconsIcon,
  Image02Icon,
  PenTool01Icon,
  PlayIcon,
  Presentation01Icon,
  Share01Icon,
  SourceCodeIcon,
  Tick02Icon,
  ViewIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { useCanWrite } from "@/features/files/use-teams";
import { FolderIcon } from "@/features/files/file-icon";
import { FolderMark } from "@/features/files/folder-mark";
import type { DesignApi } from "../extensions";
import { useKitCss, useKitFolder } from "../brand-kit/kit-data";
import { thumbnailLayout } from "../new-design/thumbnails";
import { startPresenting, PRESENT_SHORTCUT } from "../present/store";
import { copyHtml, htmlForCopy } from "./copy-html";
import {
  EXPORT_FORMATS,
  EXPORT_SCALES,
  filePerArtboard,
  folderLabel,
  formatHint,
  formatLabels,
  outputSizeLabel,
  saveLabel,
  usesScale,
  type ArtboardSize,
  type ExportFormat,
  type ExportScale,
} from "./files";
import { saveFolderChoices, type SaveFolder } from "./folders";
import { ShareLink, useShareWithPeople } from "./share-link";
import { useExporter } from "./use-export";

/*
 * Share (W110), at the end of the strip under a design (⇧⌘E): the address and who can open it, then the
 * files to make of it: the formats (PNG, JPG, SVG, PDF, Slides), the scale and the size it makes, where
 * Save puts them, Download, then Present and Copy as HTML. One artboard alone (from its menu in the strip)
 * has the files and its HTML. Exports draw live values as the person sees them, and it says so.
 */

export const EXPORT_SHORTCUT = "shift+mod+e";
export const COPY_HTML_SHORTCUT = "alt+mod+c";

export const formatIcons: Record<ExportFormat, IconSvgElement> = {
  png: Image02Icon,
  jpg: Camera01Icon,
  svg: PenTool01Icon,
  pdf: DocumentAttachmentIcon,
  slides: Presentation01Icon,
};

/** The last format and scale, for this tab: a second export starts where the first left off. */
let remembered: { format: ExportFormat; scale: ExportScale } = { format: "png", scale: 2 };

/** What Share is open for: the whole design, or one of its artboards. */
export type Sharing = { only: string | null };

export function ShareButton({ api, sharing, onSharing }: { api: DesignApi; sharing: Sharing | null; onSharing: (sharing: Sharing | null) => void }) {
  const { design } = api;
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const people = useShareWithPeople({ id: design.nodeId, name: designDisplayName(design.name) });
  // While it closes, it goes on showing what it was for.
  const last = useRef<Sharing>({ only: null });
  if (sharing) last.current = sharing;
  const { only } = sharing ?? last.current;
  return (
    <>
      <Popover open={sharing !== null} onOpenChange={(open) => onSharing(open ? { only: null } : null)}>
        <PopoverTrigger render={<Button ref={button} variant="outline" size="page" shortcut={EXPORT_SHORTCUT} />}>
          <HugeiconsIcon icon={Share01Icon} strokeWidth={1.75} data-icon="inline-start" />
          Share
        </PopoverTrigger>
        <PopoverContent
          ref={popup}
          // Not its first button: that one's tooltip would take the Escape that closes this.
          initialFocus={popup}
          // Over the whole strip, in line with its end.
          anchor={() => button.current?.closest("[data-slot=frame-strip]") ?? button.current}
          side="top"
          align="end"
          sideOffset={8}
          className="w-[360px] gap-0 overflow-x-hidden p-0"
        >
          <SharePanel
            key={only}
            api={api}
            only={only}
            onPeople={() => {
              onSharing(null);
              people.ask();
            }}
            onClose={() => onSharing(null)}
          />
        </PopoverContent>
      </Popover>
      {people.dialog}
    </>
  );
}

function SharePanel({ api, only, onPeople, onClose }: { api: DesignApi; only: string | null; onPeople: () => void; onClose: () => void }) {
  const { design } = api;
  const state = useTreeState();
  const [format, setFormat] = useState<ExportFormat>(remembered.format);
  const [scale, setScale] = useState<ExportScale>(remembered.scale);
  const canWrite = useCanWrite();
  const folders = useMemo(() => saveFolderChoices(state, design.nodeId, (each) => canWrite(each.rootId, each.id)), [state, design.nodeId, canWrite]);
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const folder = folders.find((choice) => choice.path === folderPath) ?? folders[0] ?? null;
  const exporter = useExporter(design);
  const kitFolder = useKitFolder(design.kitPath);
  const kitCss = useKitCss(kitFolder, design.kit);

  const artboards = only ? design.artboards.filter((artboard) => artboard.id === only) : design.artboards;
  const ids = artboards.map((artboard) => artboard.id);
  const sizes = artboards.map((artboard) => ({ width: artboard.tree.width, height: artboard.tree.height }));
  const hasLiveData = Object.keys(design.manifest.bindings).length > 0;
  const choose = (next: { format?: ExportFormat; scale?: ExportScale }) => {
    remembered = { format: next.format ?? format, scale: next.scale ?? scale };
    if (next.format) setFormat(next.format);
    if (next.scale) setScale(next.scale);
  };
  const choice = { artboards: ids, format, scale };

  async function copyAsHtml() {
    const picked = only ?? api.selection.artboard;
    const chosen = picked ? design.artboards.filter((artboard) => artboard.id === picked) : design.artboards;
    try {
      await copyHtml(htmlForCopy(chosen, kitCss.variables));
      toast.success(chosen.length === 1 ? "Copied the artboard as HTML" : `Copied ${chosen.length} artboards as HTML`);
      onClose();
    } catch {
      toast.error("Couldn't copy the HTML");
    }
  }

  return (
    <>
      {only ? null : (
        <>
          <div className="flex flex-col gap-2 px-3 pt-3 pb-3">
            <PopoverTitle className="px-0.5">Share</PopoverTitle>
            <ShareLink design={{ id: design.nodeId, name: designDisplayName(design.name) }} onPeople={onPeople}>
              {hasLiveData ? <LiveNote>Live data stays masked for each viewer</LiveNote> : null}
            </ShareLink>
          </div>
          <div className="h-px shrink-0 bg-border" />
        </>
      )}

      <div className="flex items-center gap-2 pt-3 pr-3 pb-2 pl-3.5">
        {only ? (
          <PopoverTitle className="min-w-0 truncate">Export {artboards[0]?.tree.name ?? "this artboard"}</PopoverTitle>
        ) : (
          <>
            <h3 className="text-sm font-semibold text-foreground">Export</h3>
            <span className="flex-1 text-xs text-muted-foreground">
              {ids.length} {ids.length === 1 ? "artboard" : "artboards"}
            </span>
          </>
        )}
      </div>

      <RadioGroup aria-label="Format" value={format} onValueChange={(next) => choose({ format: next as ExportFormat })} className="flex gap-1.5 px-3">
        {EXPORT_FORMATS.map((option) => (
          <RadioCard key={option} value={option} className="group/format min-w-0 flex-1 items-center gap-1 rounded-md bg-transparent pt-2 pb-1.5 text-2xs font-medium text-foreground data-checked:bg-primary/8">
            <HugeiconsIcon icon={formatIcons[option]} strokeWidth={1.5} aria-hidden className="size-[18px] text-muted-foreground group-data-checked/format:text-primary" />
            {formatLabels[option]}
          </RadioCard>
        ))}
      </RadioGroup>

      <FormatHint sizes={sizes} primary={design.kit?.colors.find((color) => color.role === "primary")?.value ?? null} format={format} />

      <div className="flex flex-col gap-1.5 px-3 pt-2.5 pb-3">
        {usesScale(format) ? (
          <Row label="Scale">
            <Segmented
              label="Scale"
              value={String(scale)}
              onChange={(next) => choose({ scale: Number(next) as ExportScale })}
              items={EXPORT_SCALES.map((option) => ({ value: String(option), label: `${option}x` }))}
            />
            <span className="flex-1" />
            <span className="text-xs text-muted-foreground tabular-nums">{outputSizeLabel(sizes, format, scale)}</span>
          </Row>
        ) : null}
        {folder ? (
          <Row label="Save to">
            <FolderPicker folders={folders} folder={folder} onPick={(choice) => setFolderPath(choice.path)} />
          </Row>
        ) : null}
        <div className="flex gap-2 pt-1">
          {/* The only way to have the files where the person can't save any. */}
          <Button
            variant={folder ? "outline" : "default"}
            className="flex-1"
            shortcut={folder ? undefined : EXPORT_SHORTCUT}
            loading={exporter.pending === "download"}
            onClick={() => void exporter.download(choice)}
          >
            <HugeiconsIcon icon={Download04Icon} strokeWidth={1.5} data-icon="inline-start" />
            Download
          </Button>
          {folder ? (
            <Button
              className="flex-[1.3]"
              shortcut={EXPORT_SHORTCUT}
              loading={exporter.pending === "save"}
              onClick={() => void exporter.save(choice, folder).then((saved) => saved && onClose())}
            >
              {saveLabel(format, ids.length)}
            </Button>
          ) : null}
        </div>
        {hasLiveData ? <LiveNote>Exports show live values as you see them</LiveNote> : null}
      </div>

      <div className="h-px shrink-0 bg-border" />
      <div className="flex flex-col p-1">
        {only ? null : (
          <MenuRow
            icon={PlayIcon}
            label="Present artboards"
            shortcut={PRESENT_SHORTCUT}
            onClick={() => {
              onClose();
              startPresenting(design.nodeId, api.selection.artboard);
            }}
          />
        )}
        <MenuRow icon={SourceCodeIcon} label="Copy as HTML" shortcut={COPY_HTML_SHORTCUT} onClick={() => void copyAsHtml()} />
      </div>
    </>
  );
}

function LiveNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-1.5 text-2xs text-muted-foreground">
      <HugeiconsIcon icon={ViewIcon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
      {children}
    </p>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-[26px] shrink-0 items-center gap-2">
      <span className="w-[76px] shrink-0 text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function MenuRow({ icon, label, shortcut, onClick }: { icon: IconSvgElement; label: string; shortcut: string; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      shortcut={shortcut}
      onClick={onClick}
      className="h-[26px] justify-start gap-2 rounded-sm px-2 font-normal [&_[data-slot=kbd]]:ml-auto [&_[data-slot=kbd]]:bg-transparent"
    >
      <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className="size-4" />
      {label}
    </Button>
  );
}

function FolderPicker({ folders, folder, onPick }: { folders: readonly SaveFolder[]; folder: SaveFolder; onPick: (folder: SaveFolder) => void }) {
  const state = useTreeState();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className="flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-sm border border-line-raised bg-field px-2 text-left outline-none hover:border-border-focus focus-visible:border-border-focus aria-expanded:border-border-focus"
          />
        }
      >
        {folder.node ? <FolderMark folder={folder.node} state={state} size="xs" /> : <FolderIcon className="size-3.5" />}
        <span className="min-w-0 flex-1 truncate text-xs text-foreground">{folderLabel(folder.path)}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-72 w-60">
        {folders.map((choice) => (
          <DropdownMenuItem key={choice.path} onClick={() => onPick(choice)}>
            {choice.node ? <FolderMark folder={choice.node} state={state} /> : <FolderIcon />}
            <span className="min-w-0 flex-1 truncate">{folderLabel(choice.path)}</span>
            {choice.node ? null : <DropdownMenuShortcut>new</DropdownMenuShortcut>}
            {choice.path === folder.path ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What the format makes, as a little diagram: the artboards → the files. */
function FormatHint({ sizes, primary, format }: { sizes: readonly ArtboardSize[]; /** The kit's own main color, for the first one. */ primary: string | null; format: ExportFormat }) {
  const shown = sizes.slice(0, 4).map((size) => ({ width: size.width ?? 1080, height: size.height ?? size.width ?? 1080 }));
  const layout = thumbnailLayout(shown, { width: 44, height: 14 }, 3);
  const count = sizes.length;
  const outputs = format === "pdf" ? 1 : Math.min(count, 4);
  return (
    <div className="flex items-center gap-2 px-3 pt-2" aria-hidden>
      <div className="relative h-3.5 shrink-0" style={{ width: 44 }}>
        {layout.rects.map((rect) => (
          <span
            key={rect.index}
            className="absolute rounded-[2px] bg-card shadow-[inset_0_0_0_1px_var(--line-raised)]"
            style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, background: rect.index === 0 ? (primary ?? undefined) : undefined }}
          />
        ))}
      </div>
      <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2} className="size-3 shrink-0 text-muted-foreground" />
      <div className="flex shrink-0 items-center gap-0.5">
        {Array.from({ length: outputs }, (_, index) => (
          <span
            key={index}
            className={cn(
              "rounded-[2px] bg-accent shadow-[inset_0_0_0_1px_var(--border)]",
              format === "slides" ? "h-[11px] w-[18px]" : format === "pdf" ? "h-3.5 w-[11px]" : filePerArtboard(format) ? "h-3 w-2.5" : "",
            )}
          />
        ))}
      </div>
      <span className="truncate text-2xs text-muted-foreground">{formatHint(format, count)}</span>
    </div>
  );
}
