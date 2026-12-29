import type { MouseEvent, ReactNode } from "react";
import { ChangePicture } from "@otterflo/ui/components/change-picture";
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot";
import { PageRow } from "@otterflo/ui/components/page-row";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { CUT } from "@otterflo/ui/lib/cut-text";
import { thingName } from "@otterflo/ui/lib/thing-name";
import { cn } from "@otterflo/ui/lib/utils";
import { ChangeTags, type ChangeTag } from "@/features/changes/change-tags";
import type { Picture } from "@/features/changes/picture-of";
import type { Place } from "@/features/files/home/place";
import { placeMark } from "@/features/files/home/place-mark";
import { clockTime } from "@/lib/time";
import { AskLine } from "./ask-line";
import type { Deeds } from "./deeds";
import { lineActions, LineMore, UNDER_MORE } from "./line-actions";
import type { Pointed } from "./pointing";
import { useLineTools } from "./tools";
import type { HistoryLink } from "./use-links";

/** A click on the picture is one on the title, so that it opens in a new tab, too. Not one that ends a selection. */
function clickTitle(event: MouseEvent<HTMLElement>) {
  const { target, currentTarget, metaKey, ctrlKey, shiftKey, altKey } = event;
  if (event.defaultPrevented || (target instanceof Element && target.closest("a, button, textarea, form"))) return;
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed && currentTarget.contains(selection.anchorNode)) return;
  const title = currentTarget.closest("[data-line]")?.querySelector("[data-slot=row-control]");
  title?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window, metaKey, ctrlKey, shiftKey, altKey }));
}

/** What the list knows of a line, for what is drawn on it. */
export interface LineState {
  /** It was asked about: the ring is round it, or round one of the things in it. */
  pointed: Pointed | null;
  /** The line, or the thing in it, whose menu is open. */
  openMenu: string | null;
}

export interface LineProps extends LineState {
  deeds: Deeds;
  /** Who did it, 28 wide. The second line has the name. One of several things in a line has none, and no place. */
  face?: ReactNode;
  /** An agent is at it right now, in words: "Otterflo is working on this". */
  working?: string | null;
  title: string;
  /** The title is a file's name. */
  isFile?: boolean;
  /** Where the title and the picture lead. Without it they lead nowhere. */
  link?: HistoryLink | null;
  /** What it holds opens under it: the title does that, and so does the picture. */
  opens?: { isOpen: boolean; toggle: () => void } | null;
  icon?: PartIcon;
  /** Under the title: what it is about, what was done, who did it. */
  facts: readonly ReactNode[];
  /** How it stands, and how much of it there is, under the title. */
  tags?: readonly ChangeTag[];
  place?: Place | null;
  at: string;
  /** What there is to see of it. */
  picture: Picture | null;
  /** It is still being read. */
  isReading?: boolean;
  /** Goes on the line: it is read when that comes near the screen. */
  ref?: (element: Element | null) => void;
}

/**
 * A line of History, whatever kind of change it is about: who did it and what, in which folder and when,
 * and under that what there is to see of it.
 */
export function Line({ deeds, pointed, openMenu, face, working = null, title, isFile = false, link = null, opens = null, icon, facts, tags = [], place, at, picture, isReading = false, ref }: LineProps) {
  const folder = place === undefined ? null : placeMark(place);
  const isPointed = pointed?.line === deeds.id;
  return (
    <div
      ref={ref}
      data-line={deeds.id}
      data-pointed-at={isPointed ? "" : undefined}
      data-reading={isReading ? "" : undefined}
      className="group/row flex min-w-0 scroll-my-4 flex-col"
    >
      <PageRow
        lead={face || working ? <span className="flex size-7 items-center justify-center">{working ? <WorkingDots size={20} label={working} /> : face}</span> : undefined}
        leadSpeaks={working !== null}
        title={thingName(title)}
        file={isFile}
        icon={icon}
        note={facts}
        actions={lineActions(deeds, isPointed)}
        pointed={isPointed && picture === null}
        side={
          <div className="flex items-center gap-3 text-[12px] leading-4 text-muted-foreground">
            {/* As wide as it is drawn, and a little into the gap after it, for the longest names. */}
            <div className="-mr-2 flex w-[130px] items-center gap-1.5 @max-[700px]/page:mr-0 @max-[700px]/page:w-auto">
              {folder ? (
                <>
                  <IconSlot icon={folder.icon} size={14} />
                  <span {...CUT} className="min-w-0 truncate @max-[700px]/page:sr-only">
                    {folder.name}
                  </span>
                </>
              ) : null}
            </div>
            <time dateTime={at} className={cn("min-w-[66px] text-right whitespace-nowrap", UNDER_MORE)}>
              {clockTime(at)}
            </time>
          </div>
        }
        buttons={<LineMore title={title} isOpen={openMenu === deeds.id} />}
        buttonsAt="over"
        // The buttons say that the pointer is on it, and the picture is as much a part of it: the ground is the keyboard's.
        className="min-h-[38px] before:-inset-y-1.5 hover:[--row:transparent]"
        render={link && !opens ? <a {...link} /> : undefined}
        onClick={opens?.toggle}
        aria-expanded={opens?.isOpen}
      />
      <ChangeTags tags={tags} className={cn("pt-1.5", face ? "pl-11" : "pl-1")} />
      <LineSight
        picture={picture}
        isLink={link !== null || opens !== null}
        pointed={isPointed ? pointed : null}
        // In a narrow page the buttons stand right over it, with room of their own.
        className={cn("pr-1", face ? "pl-11" : "pl-1", (deeds.ask || deeds.undo) && "@max-[560px]/page:-mt-1.5")}
      />
    </div>
  );
}

/** What there is to see of a line, and over its lower edge the small box to ask about it. */
function LineSight({ picture, isLink, pointed, className }: { picture: Picture | null; /** A click on it is one on the title. */ isLink: boolean; pointed: Pointed | null; className: string }) {
  const { asked, clear } = useLineTools();
  const isOpen = pointed?.isOpen === true;
  if (!picture && !isOpen) return null;
  return (
    <div className={cn("relative", className)}>
      {picture ? (
        <div onClick={isLink ? clickTitle : undefined} className={cn(picture.kind === "words" ? "pt-1.5" : "pt-2", isLink && "cursor-pointer")}>
          <ChangePicture {...picture} pointed={pointed !== null} />
        </div>
      ) : null}
      {isOpen ? (
        // As far down a high picture as its last line, and under a low one.
        <div className="absolute top-[max(100%-30px,min(100%+6px,80px))] right-1 z-10 w-[400px] max-w-[calc(100%-48px)] @min-[800px]/page:right-24">
          <AskLine key={pointed.line} line={pointed.line} asking={pointed.asking} onAsked={asked} onCancel={clear} />
        </div>
      ) : null}
    </div>
  );
}
