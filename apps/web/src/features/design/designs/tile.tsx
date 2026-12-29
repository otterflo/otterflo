import { Link } from "@tanstack/react-router";
import { memo, useCallback, type ReactNode } from "react";
import { AskButton, askable } from "@otterflo/ui/components/ask-button";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { Tag } from "@otterflo/ui/components/tag";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { MoreHorizontalIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { openRowMenu } from "@/features/side-panel/row-menu";
import { at } from "@/lib/links";
import type { DesignKindRef } from "../kinds/design-kind";
import { KindMark } from "../kinds/kind-icon";
import type { PictureSource } from "../kinds/preview-picture";
import { isKindId, kindBasics } from "../kinds/registry";
import type { Size } from "../new-design/thumbnails";
import { DesignCover } from "../preview/design-cover";
import { KitTilePicture } from "./kit-tile";
import type { DesignEntry } from "./list";

/*
 * A design on the wall: its picture, its name, and where it is with when it changed last. A click
 * opens it. "Ask about this" and ··· show in the picture's corner while the pointer or the keyboard is on
 * it, and only the first of them points at the design.
 */

/** Room round the ring of what is pointed at, and its line. */
const RING = 5;

export interface TilePlace {
  x: number;
  y: number;
  width: number;
  /** The picture's. */
  height: number;
  /** Two columns wide, with room for its first artboards side by side. */
  wide: boolean;
}

export interface TileProps extends TilePlace {
  design: DesignEntry;
  /** Null while its design.json is read, and for a brand kit. */
  kind: DesignKindRef | null;
  source: PictureSource;
  /** The folder it is in: its team, Private, or that it was shared. */
  team: { icon?: ReactNode; name: string };
  /** "9:04 AM", "Friday", "Dec 17". */
  when: string;
  isNew: boolean;
  /** The files an agent writes in it now; null when none does. */
  writing: ReadonlySet<string> | null;
  isPointed: boolean;
  /** Its menu is open: the buttons in the corner stay. */
  hasMenu: boolean;
  /** Its place isn't sure yet: only its gray shows. */
  waits: boolean;
  onAsk: (design: DesignEntry) => void;
  onShape: (designId: string, size: Size | null) => void;
}

/** What kind of design it is, said only where its picture can't: "PCB". */
const kindWord = (kind: DesignKindRef | null): string | null => (kind && isKindId(kind.id) ? kindBasics(kind.id).short : null);

export const DesignTile = memo(function DesignTile({ design, kind, source, team, when, isNew, writing, isPointed, hasMenu, waits, onAsk, onShape, x, y, width, height, wide }: TileProps) {
  const { node } = design;
  const onSize = useCallback((size: Size | null) => onShape(node.id, size), [onShape, node.id]);
  const mark = (
    <span className="m-auto flex">
      <KindMark kind={kind} className="size-10" />
    </span>
  );
  return (
    <li
      data-design={node.id}
      data-pointed={isPointed ? "" : undefined}
      className={cn("group/tile", askable, "absolute", hasMenu && "[--ask:1]")}
      style={{ left: x, top: y, width }}
    >
      <Link {...at.design(node)} onPointerEnter={showCutText} className="flex min-w-0 flex-col outline-none">
        <span className={cn("relative flex shrink-0 overflow-hidden rounded-xl bg-canvas text-muted-foreground outline-offset-2 outline-border-focus group-has-[a:focus-visible]/tile:outline-2", waits && "animate-pulse")} style={{ height }}>
          <span className={cn("flex min-w-0 flex-1", waits && "opacity-0")}>
            {design.isKit ? (
              <KitTilePicture design={design} width={width} />
            ) : source.storage ? (
              <DesignCover
                storage={source.storage}
                workspaceId={source.workspaceId}
                state={source.state}
                folderId={node.id}
                fallback={mark}
                fit="fill"
                frames={wide ? 4 : 1}
                writing={writing}
                onSize={onSize}
              />
            ) : (
              mark
            )}
          </span>
          {/* Over the picture, whatever its colors: its edge, and that the pointer is on it. For the keyboard there is a ring around it too. */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-[inherit] border border-foreground/9 group-hover/tile:border-border-focus/60 group-has-[a:focus-visible]/tile:border-border-focus dark:border-foreground/8"
          />
        </span>
        <TileWords design={design} kind={kind} team={team} when={when} isNew={isNew} isWritten={writing !== null} waits={waits} />
      </Link>
      {isPointed ? (
        <span aria-hidden className="pointer-events-none absolute rounded-2xl border-2 border-primary" style={{ inset: -RING, bottom: "auto", height: height + 2 * RING }} />
      ) : null}
      {waits ? null : (
        <span className="absolute top-1.5 right-1.5 z-10 flex gap-1">
          <AskButton onAsk={() => onAsk(design)} className="static" />
          <button
            type="button"
            aria-label={`More for ${design.stem}`}
            title="More"
            aria-haspopup="menu"
            aria-expanded={hasMenu}
            onClick={(event) => openRowMenu(event.currentTarget)}
            className="flex size-6 shrink-0 items-center justify-center rounded-sm border border-line-raised bg-card text-muted-foreground opacity-(--ask) outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground pointer-coarse:opacity-100"
          >
            <IconSlot icon={MoreHorizontalIcon} />
          </button>
        </span>
      )}
    </li>
  );
});

function TileWords({
  design,
  kind,
  team,
  when,
  isNew,
  isWritten,
  waits,
}: Pick<TileProps, "design" | "kind" | "team" | "when" | "isNew" | "waits"> & { isWritten: boolean }) {
  if (waits) {
    return (
      <span className="flex h-[46px] flex-col gap-2.5 pt-3.5">
        <span className="h-2.5 w-2/5 animate-pulse rounded-full bg-canvas" />
        <span className="h-2 w-3/5 animate-pulse rounded-full bg-canvas" />
        <span className="sr-only">{design.stem}</span>
      </span>
    );
  }
  return (
    <>
      <span className="mt-2 flex h-5 min-w-0 items-center gap-2 text-sm">
        <span {...CUT} className="min-w-0 truncate font-medium text-foreground">
          {design.stem}
        </span>
        {isNew ? (
          <Tag tone="blue" size="row">
            New
          </Tag>
        ) : null}
        {isWritten ? <WorkingDots label="An agent is working on it" /> : null}
      </span>
      <span className="flex h-[18px] min-w-0 items-center gap-[5px] text-xs text-muted-foreground">
        {team.icon ? <IconSlot icon={team.icon} size={14} /> : null}
        <span {...CUT} className="min-w-0 truncate">
          {[kindWord(kind), team.name, when].filter(Boolean).join(" · ")}
        </span>
      </span>
    </>
  );
}
