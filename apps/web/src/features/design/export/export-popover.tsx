import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowDown01Icon,
  ArrowRight02Icon,
  Camera01Icon,
  DocumentAttachmentIcon,
  Download04Icon,
  Folder01Icon,
  HugeiconsIcon,
  Image02Icon,
  Link01Icon,
  PenTool01Icon,
  PlayIcon,
  Presentation01Icon,
  SourceCodeIcon,
  Tick02Icon,
  Upload04Icon,
  ViewIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, urlIn } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useTeamsByRoot } from "@/features/files/use-teams";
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
  type ExportFormat,
  type ExportScale,
} from "./files";
import { saveFolderChoices, type SaveFolder } from "./folders";
import { useExporter } from "./use-export";

/*
 * Export and share (W110): the toolbar's Export button (⇧⌘E) opens a popover with the formats
 * (PNG, JPG, SVG, PDF, Slides), the scale and the size it makes, where Save puts the files,
 * Download, then Present and Copy as HTML, and Share: the design's address and who can open it.
 * Exports draw live values as the person sees them, and the popover says so.
 */

export const EXPORT_SHORTCUT = "shift+mod+e";
export const COPY_HTML_SHORTCUT = "alt+mod+c";
const COPY_LINK_SHORTCUT = "mod+l";

export const formatIcons: Record<ExportFormat, IconSvgElement> = {
  png: Image02Icon,
  jpg: Camera01Icon,
  svg: PenTool01Icon,
  pdf: DocumentAttachmentIcon,
  slides: Presentation01Icon,
};

/** The last format and scale, for this tab: a second export starts where the first left off. */
let remembered: { format: ExportFormat; scale: ExportScale } = { format: "png", scale: 2 };

export function ExportAction({ api }: { api: DesignApi }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant="outline" size="sm" shortcut={EXPORT_SHORTCUT} disabled={api.design.artboards.length === 0} />
        }
      >
        <HugeiconsIcon icon={Upload04Icon} strokeWidth={1.5} data-icon="inline-start" />
        Export
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-[360px] gap-0 overflow-hidden p-0">
        {open ? <ExportPanel api={api} onClose={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  );
}

function ExportPanel({ api, onClose }: { api: DesignApi; onClose: () => void }) {
  const { design } = api;
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const opener = useOpenItem();
  const { byRoot } = useTeamsByRoot();
  const [format, setFormat] = useState<ExportFormat>(remembered.format);
  const [scale, setScale] = useState<ExportScale>(remembered.scale);
  const folders = useMemo(() => saveFolderChoices(state, design.nodeId), [state, design.nodeId]);
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const folder = folders.find((choice) => choice.path === folderPath) ?? folders[0] ?? null;
  const exporter = useExporter(design);
  const kitFolder = useKitFolder(design.kitPath);
  const kitCss = useKitCss(kitFolder, design.kit);

  const ids = design.artboards.map((artboard) => artboard.id);
  const sizes = design.artboards.map((artboard) => ({ width: artboard.tree.width, height: artboard.tree.height }));
  const choose = (next: { format?: ExportFormat; scale?: ExportScale }) => {
    remembered = { format: next.format ?? format, scale: next.scale ?? scale };
    if (next.format) setFormat(next.format);
    if (next.scale) setScale(next.scale);
  };
  const choice = { artboards: ids, format, scale };

  const node = getNode(state, design.nodeId);
  const team = node ? byRoot.get(node.rootId) : undefined;
  // The design's address where it is open (shell/open-item.ts): in Files its file address, in
  // Design its Design address; each opens it there (contracts/web-addresses.md).
  const opening = opener.opening({ kind: "design", design: { id: design.nodeId, name: design.name } });
  const link = urlIn(workspace.slug, opening.how === "go" ? opening.to : at.design({ id: design.nodeId, name: design.name }));

  async function copyAsHtml() {
    const chosen = api.selection.artboard ? design.artboards.filter((artboard) => artboard.id === api.selection.artboard) : design.artboards;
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
      <div className="flex items-center gap-2 pt-3 pr-3 pb-2 pl-3.5">
        <PopoverTitle className="text-sm">Export</PopoverTitle>
        <span className="flex-1 text-xs text-muted-foreground">
          {ids.length} {ids.length === 1 ? "artboard" : "artboards"}
        </span>
      </div>

      <div role="radiogroup" aria-label="Format" className="flex gap-1.5 px-3">
        {EXPORT_FORMATS.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={option === format}
            onClick={() => choose({ format: option })}
            className={cn(
              "flex flex-1 flex-col items-center gap-1 rounded-md pt-2 pb-1.5 text-2xs font-medium text-foreground shadow-[inset_0_0_0_1px_var(--color-border)] outline-none transition-shadow",
              "hover:shadow-[inset_0_0_0_1px_var(--color-border-focus)] focus-visible:shadow-[inset_0_0_0_1px_var(--color-border-focus)]",
              option === format && "bg-tint font-semibold text-tint-foreground shadow-[inset_0_0_0_1.5px_var(--color-primary)] hover:shadow-[inset_0_0_0_1.5px_var(--color-primary)]",
            )}
          >
            <HugeiconsIcon
              icon={formatIcons[option]}
              strokeWidth={1.5}
              aria-hidden
              className={cn("size-[18px]", option === format ? "text-tint-foreground" : "text-muted-foreground")}
            />
            {formatLabels[option]}
          </button>
        ))}
      </div>

      <FormatHint api={api} format={format} />

      <div className="flex flex-col gap-1.5 px-3 pt-2.5 pb-3">
        {usesScale(format) ? (
          <Row label="Scale">
            <div role="radiogroup" aria-label="Scale" className="flex gap-0.5 rounded-sm bg-muted p-0.5">
              {EXPORT_SCALES.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={option === scale}
                  onClick={() => choose({ scale: option })}
                  className={cn(
                    "flex h-5 w-[34px] items-center justify-center rounded-[4px] text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground",
                    option === scale && "bg-background font-medium text-foreground shadow-segment",
                  )}
                >
                  {option}x
                </button>
              ))}
            </div>
            <span className="flex-1" />
            <span className="text-xs text-muted-foreground tabular-nums">{outputSizeLabel(sizes, format, scale)}</span>
          </Row>
        ) : null}
        <Row label="Save to">
          <FolderPicker folders={folders} folder={folder} onPick={(choice) => setFolderPath(choice.path)} />
        </Row>
        <div className="flex gap-2 pt-1">
          <Button variant="outline" className="flex-1" loading={exporter.pending === "download"} onClick={() => void exporter.download(choice)}>
            <HugeiconsIcon icon={Download04Icon} strokeWidth={1.5} data-icon="inline-start" />
            Download
          </Button>
          <Button
            className="flex-[1.3]"
            shortcut={EXPORT_SHORTCUT}
            loading={exporter.pending === "save"}
            disabled={!folder}
            onClick={() => folder && void exporter.save(choice, folder).then((saved) => saved && onClose())}
          >
            {saveLabel(format, ids.length)}
          </Button>
        </div>
        <p className="flex items-center gap-1.5 pt-0.5 text-2xs text-muted-foreground">
          <HugeiconsIcon icon={ViewIcon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
          Exports show live values as you see them
        </p>
      </div>

      <div className="h-px shrink-0 bg-border" />
      <div className="flex flex-col p-1">
        <MenuRow
          icon={PlayIcon}
          label="Present artboards"
          shortcut={PRESENT_SHORTCUT}
          onClick={() => {
            onClose();
            startPresenting(design.nodeId, api.selection.artboard);
          }}
        />
        <MenuRow icon={SourceCodeIcon} label="Copy as HTML" shortcut={COPY_HTML_SHORTCUT} onClick={() => void copyAsHtml()} />
      </div>

      <div className="h-px shrink-0 bg-border" />
      <div className="flex flex-col gap-2 px-3 pt-2.5 pb-3">
        <span className="text-sm font-semibold text-foreground">Share</span>
        <div className="flex h-[30px] shrink-0 items-center gap-1.5 rounded-md border border-border pr-1 pl-2">
          <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={link}>
            {link.replace(/^https?:\/\//, "")}
          </span>
          <Button
            variant="secondary"
            size="sm"
            shortcut={COPY_LINK_SHORTCUT}
            className="h-[22px] border-0 bg-accent"
            onClick={() =>
              void navigator.clipboard
                .writeText(link)
                .then(() => toast.success("Link copied"))
                .catch(() => toast.error("Couldn't copy the link"))
            }
          >
            Copy
          </Button>
        </div>
        <div className="flex h-[26px] shrink-0 items-center gap-2">
          <TeamFolderSquare team={team ?? { color: "indigo" }} size={16} />
          <span className="min-w-0 flex-1 truncate text-sm text-foreground">
            {team?.isGeneral ? `Everyone in ${workspace.name}` : `People who can open ${team?.name ?? "its folder"}`}
          </span>
          {team && !team.isGeneral ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              {team.memberCount} {team.memberCount === 1 ? "person" : "people"}
            </span>
          ) : null}
        </div>
        <p className="flex items-center gap-1.5 text-2xs text-muted-foreground">
          <HugeiconsIcon icon={ViewIcon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
          Live data stays masked for each viewer
        </p>
      </div>
    </>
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

function FolderPicker({ folders, folder, onPick }: { folders: readonly SaveFolder[]; folder: SaveFolder | null; onPick: (folder: SaveFolder) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className="flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-sm border border-border bg-muted px-2 text-left outline-none hover:border-border-focus focus-visible:border-border-focus aria-expanded:border-border-focus"
          />
        }
      >
        <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} aria-hidden className="size-[13px] shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs text-foreground">{folder ? folderLabel(folder.path) : "No folder"}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-72 w-60">
        {folders.map((choice) => (
          <DropdownMenuItem key={choice.path} onClick={() => onPick(choice)}>
            <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{folderLabel(choice.path)}</span>
            {choice.node ? null : <DropdownMenuShortcut>new</DropdownMenuShortcut>}
            {choice.path === folder?.path ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What the format makes, as a little diagram: the artboards → the files. */
function FormatHint({ api, format }: { api: DesignApi; format: ExportFormat }) {
  const sizes = api.design.artboards.slice(0, 4).map((artboard) => ({
    width: artboard.tree.width ?? 1080,
    height: artboard.tree.height ?? artboard.tree.width ?? 1080,
  }));
  const layout = thumbnailLayout(sizes, { width: 44, height: 14 }, 3);
  const primary = api.design.kit?.colors.find((color) => color.role === "primary")?.value ?? "#4338CA";
  const count = api.design.artboards.length;
  const outputs = format === "pdf" ? 1 : Math.min(count, 4);
  return (
    <div className="flex items-center gap-2 px-3 pt-2" aria-hidden>
      <div className="relative h-3.5 shrink-0" style={{ width: 44 }}>
        {layout.rects.map((rect) => (
          <span
            key={rect.index}
            className="absolute rounded-[2px] shadow-[inset_0_0_0_1px_#D9DCE8]"
            style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, background: rect.index === 0 ? primary : "#F4F6FB" }}
          />
        ))}
      </div>
      <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2} className="size-3 shrink-0 text-muted-foreground" />
      <div className="flex shrink-0 items-center gap-0.5">
        {Array.from({ length: outputs }, (_, index) => (
          <span
            key={index}
            className={cn(
              "rounded-[2px] bg-accent shadow-[inset_0_0_0_1px_var(--color-border)]",
              format === "slides" ? "h-[11px] w-[18px]" : format === "pdf" ? "h-3.5 w-[11px]" : filePerArtboard(format) ? "h-3 w-2.5" : "",
            )}
          />
        ))}
      </div>
      <span className="truncate text-2xs text-muted-foreground">{formatHint(format, count)}</span>
    </div>
  );
}
