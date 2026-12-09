import { useNavigate } from "@tanstack/react-router";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { ToolTile } from "@otterflo/ui/components/tool-tile";
import {
  ArrowDataTransferHorizontalIcon,
  ArrowRight01Icon,
  File02Icon,
  GridTableIcon,
  HugeiconsIcon,
  Image01Icon,
  AgentSparkleIcon,
  Upload01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import type { TreeNode } from "@/lib/tree/tree-state";
import { at } from "@/lib/links";
import { MacAppStrip } from "@/features/desktop/get-mac-app";
import { FolderIcon, TeamFolderSquare } from "./file-icon";
import { useFileActions } from "./use-file-actions";

/**
 * An empty folder (W03, first run): its square and "General is empty", then three ways in:
 * upload files (⌘↵, or drop them anywhere here), mount a tool, or connect Claude Code. Files Home
 * shows it for a workspace with no files yet, with its own `title` and, in a browser, a fourth way
 * in under the cards: the desktop app for the browser's OS, with the workspace as a drive in
 * Finder on the Mac or a folder elsewhere (`macApp`).
 */
export function FirstRun({ folder, team, title, macApp = false }: { folder: TreeNode; team: Team | undefined; title?: string; macApp?: boolean }) {
  const navigate = useNavigate();
  const actions = useFileActions();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const square =
    folder.parentId === null ? (
      <TeamFolderSquare team={team ?? { color: "indigo" }} size={28} />
    ) : (
      <span className="flex size-7 items-center justify-center rounded-[7px] border border-border bg-muted text-muted-foreground">
        <FolderIcon className="size-[15px]" />
      </span>
    );

  return (
    <ShortcutScope
      page
      className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto bg-background px-6 pt-[212px] pb-16"
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        setDragging(false);
        const files = Array.from(event.dataTransfer.files);
        if (files.length === 0) return;
        event.preventDefault();
        void actions.upload(folder.id, files);
      }}
    >
      <div className="flex flex-col items-center gap-3.5">
        {folder.parentId === null ? (
          <TeamFolderSquare team={team ?? { color: "indigo" }} size={32} />
        ) : (
          <span className="flex size-8 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
            <FolderIcon className="size-[18px]" />
          </span>
        )}
        <h1 className="text-[20px] leading-[26px] font-semibold tracking-[-0.01em]">{title ?? `${folder.name} is empty`}</h1>
      </div>

      <div className="flex flex-wrap justify-center gap-4 pt-9">
        <StartCard
          dashed
          active={dragging}
          illustration={
            <>
              <span className="flex items-center gap-1">
                <FileKindTile icon={File02Icon} />
                <FileKindTile icon={GridTableIcon} />
                <FileKindTile icon={Image01Icon} />
              </span>
              <Arrow />
              {square}
            </>
          }
          text={`Drop files anywhere in ${folder.name}`}
          action={
            <Button shortcut="mod+enter" onClick={() => input.current?.click()}>
              <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
              Upload files
            </Button>
          }
        />
        <StartCard
          illustration={
            <>
              <span className="flex items-center gap-1">
                <ToolTile tool="github" size={28} label="" />
                <ToolTile tool="postgres" size={28} label="" />
                <ToolTile tool="google-drive" size={28} label="" />
              </span>
              <Arrow />
              {square}
            </>
          }
          text="Mount a database, repo or drive"
          action={
            <Button variant="outline" onClick={() => void navigate({ ...at.plugins(), search: {} })}>
              Connect a tool
            </Button>
          }
        />
        <StartCard
          illustration={
            <>
              <span className="flex size-7 items-center justify-center rounded-[7px] bg-agent text-primary-foreground">
                <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={2} aria-hidden className="size-4" />
              </span>
              <HugeiconsIcon
                icon={ArrowDataTransferHorizontalIcon}
                strokeWidth={1.5}
                aria-hidden
                className="size-4 text-muted-foreground"
              />
              {square}
            </>
          }
          text="Claude Code works in these files"
          action={
            <Button variant="outline" onClick={() => void navigate(at.settings("api-keys"))}>
              Connect Claude Code
            </Button>
          }
        />
      </div>
      {macApp ? <MacAppStrip className="mt-4" /> : null}

      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length > 0) void actions.upload(folder.id, files);
        }}
      />
    </ShortcutScope>
  );
}

function StartCard({
  illustration,
  text,
  action,
  dashed = false,
  active = false,
}: {
  illustration: ReactNode;
  text: string;
  action: ReactNode;
  dashed?: boolean;
  active?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex w-[236px] shrink-0 flex-col items-center gap-3.5 rounded-xl border px-5 pt-6 pb-[18px] transition-colors",
        dashed ? "border-dashed border-border-focus/60" : "border-border",
        active && "border-primary bg-tint",
      )}
    >
      <div aria-hidden className="flex h-10 shrink-0 items-center gap-2">
        {illustration}
      </div>
      <p className="text-center text-xs text-muted-foreground">{text}</p>
      {action}
    </div>
  );
}

function FileKindTile({ icon }: { icon: IconSvgElement }) {
  return (
    <span className="flex h-8 w-7 items-center justify-center rounded-sm border border-border bg-background text-muted-foreground">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} className="size-3.5" />
    </span>
  );
}

function Arrow() {
  return <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} className="size-3.5 text-muted-foreground" />;
}
