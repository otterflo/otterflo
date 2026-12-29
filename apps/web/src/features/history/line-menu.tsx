import { useRef, useState, type MouseEvent, type ReactNode, type SyntheticEvent } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { AiChat02Icon, Undo02Icon, ArrowUpRight01Icon, BubbleChatIcon, HistoryIcon, HugeiconsIcon, Link01Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import type { Deeds } from "./deeds";
import type { LineTools } from "./tools";
import type { HistoryLink } from "./use-links";

/**
 * One menu for all the lines in it, each marked with its id as `data-line`: it opens with a right click,
 * with a long press, with the keyboard's menu key and from a line's ···. `children` draws the lines, and
 * gets the id of the one whose menu is open.
 */
export function LinesMenu({ lines, children }: { lines: LineTools["lines"]; children: (openLine: string | null) => ReactNode }) {
  const [menu, setMenu] = useState<{ deeds: Deeds; isOpen: boolean } | null>(null);
  const under = useRef<string | null>(null);
  // Asking takes the keyboard with it, into the small box at the line.
  const isAsking = useRef(false);
  const lineAt = (key: string | null) => (key === null ? undefined : lines.get(key)?.current);
  const note = ({ target }: SyntheticEvent) => {
    const element = target as Element;
    // A field keeps the browser's own menu, for pasting.
    under.current = element.closest("form") ? null : (element.closest<HTMLElement>("[data-line]")?.dataset.line ?? null);
  };
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (open) isAsking.current = false;
        // While it closes, it goes on showing what it was about.
        const deeds = open ? lineAt(under.current) : menu?.deeds;
        setMenu(deeds ? { deeds, isOpen: open } : null);
      }}
    >
      <ContextMenuTrigger
        render={<div className="flex flex-col" />}
        onPointerDownCapture={note}
        onContextMenuCapture={note}
        onContextMenu={(event: MouseEvent & { preventBaseUIHandler?: () => void }) => {
          if (!lineAt(under.current)) event.preventBaseUIHandler?.();
        }}
      >
        {children(menu?.isOpen ? menu.deeds.id : null)}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52" finalFocus={() => !isAsking.current}>
        {menu ? (
          <LineMenuItems
            deeds={menu.deeds}
            onAsk={() => {
              isAsking.current = true;
            }}
          />
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function LineMenuItems({ deeds, onAsk }: { deeds: Deeds; onAsk?: () => void }) {
  const { open, versions, maker, ask, undo } = deeds;
  const leads = open || versions || maker;
  const link = versions ?? open;
  return (
    <>
      {open ? <LinkItem icon={ArrowUpRight01Icon} words="Open" link={open} /> : null}
      {versions ? <LinkItem icon={HistoryIcon} words="Version history" link={versions} /> : null}
      {maker ? <LinkItem icon={BubbleChatIcon} words={maker.words} link={maker.link} /> : null}
      {leads && (ask || undo) ? <DropdownMenuSeparator /> : null}
      {ask ? (
        <Item
          icon={AiChat02Icon}
          words={ask.words}
          onClick={() => {
            onAsk?.();
            ask.run();
          }}
        />
      ) : null}
      {undo ? <Item icon={Undo02Icon} words={undo.words} isOff={undo.busy || undo.waits !== null} onClick={undo.run} /> : null}
      {link ? (
        <>
          <DropdownMenuSeparator />
          <Item icon={Link01Icon} words="Copy link" onClick={() => copy(link)} />
        </>
      ) : null}
    </>
  );
}

const icon = (of: IconSvgElement) => <HugeiconsIcon icon={of} strokeWidth={1.5} aria-hidden />;

function Item({ icon: of, words, isOff = false, onClick }: { icon: IconSvgElement; words: string; isOff?: boolean; onClick: () => void }) {
  return (
    <DropdownMenuItem disabled={isOff} onClick={onClick}>
      {icon(of)}
      {words}
    </DropdownMenuItem>
  );
}

function LinkItem({ icon: of, words, link }: { icon: IconSvgElement; words: string; link: HistoryLink }) {
  return (
    <DropdownMenuItem render={<a {...link} />}>
      {icon(of)}
      {words}
    </DropdownMenuItem>
  );
}

function copy({ href }: HistoryLink): void {
  void navigator.clipboard.writeText(new URL(href, window.location.origin).href).then(
    () => toast.success("Link copied"),
    () => toast.error("Couldn't copy the link"),
  );
}
