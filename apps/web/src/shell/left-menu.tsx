import { Link } from "@tanstack/react-router";
import { useEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { OtterLogo } from "@otterflo/ui/components/otter-face";
import { cn } from "@otterflo/ui/lib/utils";
import { AnyIcon } from "@/features/icons/any-icon";
import { at, type Target } from "@/lib/links";
import type { ActivityDefinition } from "./activity";
import { isPlainClick, markedInMenu, type MenuClick, type MenuOrder } from "./menu";
import { windowChrome, windowDragRegion } from "./window-chrome";

type SectionTarget = Target & { hash?: string; search?: true; disabled?: boolean };

/**
 * What fits, from the menu's own height (`100cqh`) and how many sections it shows (`--sections`).
 * The gaps shrink first, from 10 to 2, then the sections, from 60 to 40 with their names kept, the icon
 * from 48 down; only then the top group scrolls, in a window lower than about 520 with every section in the
 * menu. `--edge` is the room over the first section and under the last one, as much as at their sides.
 */
const FIT = {
  "--edge": "6px",
  "--gap": "clamp(2px, (100cqh - var(--top-row) - 2 * var(--edge) - 60px * var(--sections)) / (var(--sections) - 1), 10px)",
  "--section": "clamp(40px, (100cqh - var(--top-row) - 2 * var(--edge) - 2px * (var(--sections) - 1)) / var(--sections), 60px)",
  "--menu-icon": "clamp(22px, var(--section) - 20px, 28px)",
  "--name-gap": "clamp(1px, var(--section) - 44px, 4px)",
};

/**
 * A line at the top or the bottom of the top group while it hides sections there: the group's own
 * ground, which scrolls with them, covers it where they end.
 */
const HIDDEN_EDGES: CSSProperties = {
  backgroundImage: ["var(--sidebar)", "var(--sidebar)", "var(--border)", "var(--border)"].map((color) => `linear-gradient(${color}, ${color})`).join(", "),
  backgroundPosition: "top, bottom, top, bottom",
  backgroundSize: "100% 1px",
  backgroundRepeat: "no-repeat",
  backgroundAttachment: "local, local, scroll, scroll",
};

/**
 * The left menu: the app's sections, each its colorful icon over its name, 70 wide with a line at
 * its right. Its order is ./registry.ts's `menu` and never changes, so a section is always in its
 * place; Settings isn't here (it is in the workspace menu, and under ⌘,). A click on the open
 * section hides or shows its side panel; ./menu.ts has what a click does.
 *
 * `footer` is the workspace row's icons while the side panel is hidden (./workspace-row.tsx). They
 * aren't sections, so they stand under the menu and not in it.
 *
 * Its first row holds the logo, or in the Mac app its traffic lights with nothing drawn there, and
 * moves the window. On the Mac the menu's line starts under that row, or it would run beside the green
 * light. The side panel's button is never here: an open panel has it before its title, a closed one at
 * the start of the top row of the page beside the menu (LeadingPanelToggle).
 */
export function LeftMenu({
  menu,
  openId,
  hidden,
  onOpenAgain,
  targetFor,
  footer,
}: {
  menu: MenuOrder;
  /** The section whose page is open, in the menu or not; null for none. */
  openId: string | null;
  /** The sections the person took out of the menu (`useMenuApps`). */
  hidden: readonly string[];
  /** The open section was clicked: does what that does there, and answers with it. */
  onOpenAgain: (section: ActivityDefinition) => MenuClick;
  /** Outside a workspace, supply local destinations instead of workspace links. */
  targetFor?: (section: ActivityDefinition) => SectionTarget;
  footer?: ReactNode;
}) {
  const mac = windowChrome() === "mac";
  const shown = (section: ActivityDefinition) => !hidden.includes(section.id);
  const top = menu.top.filter(shown);
  const bottom = menu.bottom.filter(shown);
  const markedId = markedInMenu(openId, hidden);

  // In a window too low for all of them, the open section is in view. It stays so when the menu gets lower under it (an agent
  // starts, a status comes), unless the person scrolled it away.
  const marked = useRef<HTMLAnchorElement>(null);
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Some browsers answer with a promise, which an effect can't return.
    const show = () => void marked.current?.scrollIntoView({ block: "nearest" });
    show();
    const { current } = group;
    if (!current || typeof ResizeObserver === "undefined") return;
    let height = current.clientHeight;
    const observer = new ResizeObserver(() => {
      const before = height;
      height = current.clientHeight;
      const end = (marked.current?.getBoundingClientRect().bottom ?? 0) - current.getBoundingClientRect().top;
      if (end > height && end <= before) show();
    });
    observer.observe(current);
    return () => observer.disconnect();
  }, [markedId]);

  const row = (section: ActivityDefinition) => (
    <Section
      key={section.id}
      ref={section.id === markedId ? marked : undefined}
      section={section}
      target={targetFor?.(section)}
      open={section.id === openId}
      marked={section.id === markedId}
      onOpenAgain={onOpenAgain}
    />
  );
  return (
    <div
      className={cn(
        "flex w-[70px] shrink-0 flex-col border-r bg-sidebar",
        mac ? "relative border-transparent after:absolute after:top-(--top-row) after:-right-px after:bottom-0 after:w-px after:bg-border" : "border-border",
      )}
    >
      <nav aria-label="Main menu" className="min-h-0 flex-1 overflow-y-auto [container-type:size] [scrollbar-width:none]">
        <div style={{ ...FIT, "--sections": top.length + bottom.length } as CSSProperties} className="flex h-full flex-col pb-(--edge)">
          <div {...windowDragRegion()} className="flex h-(--top-row) shrink-0 items-center justify-center select-none">
            {/* The Mac's traffic lights stand here (./window-chrome.tsx). */}
            {mac ? null : <OtterLogo size={30} className="pointer-events-none" />}
          </div>
          <div ref={group} style={HIDDEN_EDGES} className="flex min-h-[98px] flex-col items-center gap-(--gap) overflow-y-auto pt-(--edge) [scrollbar-width:none]">
            {top.map(row)}
          </div>
          <div className="mt-auto flex shrink-0 flex-col items-center gap-(--gap) pt-(--gap)">{bottom.map(row)}</div>
        </div>
      </nav>
      {footer ? <div className="flex shrink-0 flex-col items-center gap-1 pb-2">{footer}</div> : null}
    </div>
  );
}

// The router marks a link as the current page for every page under its address, which for Home is
// every page there is. The menu says itself which section is open.
const EXACT = { exact: true };

function Section({
  ref,
  section,
  target = at.activity(section.path),
  open,
  marked,
  onOpenAgain,
}: {
  ref?: React.Ref<HTMLAnchorElement>;
  section: ActivityDefinition;
  target?: SectionTarget;
  open: boolean;
  /** Drawn as the one the person is in: the open one, or Apps for one that isn't in the menu. */
  marked: boolean;
  onOpenAgain: (section: ActivityDefinition) => MenuClick;
}) {
  // The second click of a double-click finds the section open that the first one opened: it does
  // nothing then, or it would hide the side panel (or leave the file) the person just came for. Nor
  // does it take the cursor from the box where the first one put it, which pressing the mouse does.
  const before = useRef<MenuClick>("link");
  const isSecond = (event: MouseEvent) => isPlainClick(event) && event.detail > 1 && before.current !== "panel";
  const onClick = (event: MouseEvent) => {
    if (!isPlainClick(event)) return;
    if (isSecond(event)) return event.preventDefault();
    before.current = open ? onOpenAgain(section) : "link";
    if (before.current !== "link") event.preventDefault();
  };
  return (
    <Link
      {...target}
      ref={ref}
      activeOptions={EXACT}
      aria-current={open ? "page" : marked ? "true" : undefined}
      data-active={marked ? "" : undefined}
      onMouseDown={(event) => isSecond(event) && event.preventDefault()}
      onClick={onClick}
      className={cn(
        "relative flex h-(--section) w-[58px] shrink-0 flex-col items-center justify-center gap-(--name-gap) rounded-xl text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent focus-visible:text-foreground",
        "data-active:bg-selected data-active:text-foreground data-active:hover:bg-selected data-active:focus-visible:bg-selected-hover",
      )}
    >
      {/* `size-7` says how the drawing is cropped, and the menu's height how large it is. */}
      <AnyIcon icon={section.icon} className="size-7 size-(--menu-icon)!" />
      <span className="max-w-full truncate text-2xs font-medium">{section.label}</span>
      {section.useBadge ? <Count useBadge={section.useBadge} /> : null}
    </Link>
  );
}

/** How many wait in a section, over its icon. One or two digits start at the same place; "99+" grows to the left, to stay on its section. */
function Count({ useBadge }: { useBadge: () => number | null | undefined }) {
  const count = useBadge();
  if (!count) return null;
  return (
    <>
      <span className="sr-only">, {count} new</span>
      <span aria-hidden className="absolute top-1 right-px flex min-w-[21px]">
        <span className="flex h-3.5 min-w-4 items-center justify-center rounded-[5px] bg-primary px-[3px] text-[10px] leading-3 font-semibold text-primary-foreground tabular-nums">
          {count > 99 ? "99+" : count}
        </span>
      </span>
    </>
  );
}
