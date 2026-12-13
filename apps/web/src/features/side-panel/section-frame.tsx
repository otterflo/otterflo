import { Fragment, useState, type DragEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, ArrowDown01Icon, ArrowRight01Icon, HugeiconsIcon, MoreHorizontalIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { SectionMenuItem } from "./registry";

/** What a dragged section carries: its id. */
export const SECTION_DRAG_TYPE = "application/x-otterflo-section";

/**
 * A side panel section (Paper "Side panel · section states"): its small gray name, and on hover a
 * chevron and its ··· menu (Collapse, Move up, Move down, and its own new item). Clicking the name
 * collapses or opens it; dragging the name moves the whole section. Collapsed, it keeps its place
 * and shows a primary dot when something new arrives inside.
 */
export function SectionFrame({
  id,
  label,
  labelIcon,
  collapsed,
  dot,
  first,
  last,
  dropLine,
  newItem,
  menuItems = [],
  headerActions = [],
  onToggle,
  onMove,
  onDragStart,
  onDragEnd,
  children,
}: {
  id: string;
  label: string;
  labelIcon?: ReactNode;
  collapsed: boolean;
  dot: boolean;
  first: boolean;
  last: boolean;
  /** A dragged section would land right before this one: the primary line shows at its top. */
  dropLine: boolean;
  newItem: SectionMenuItem | null;
  /** The section's own items in its ··· menu, after the rest. */
  menuItems?: readonly SectionMenuItem[];
  /** Icon buttons on the header before the new item (Team Folders: Collapse all folders), also in the ··· menu. */
  headerActions?: readonly SectionMenuItem[];
  onToggle: () => void;
  onMove: (delta: -1 | 1) => void;
  onDragStart: (event: DragEvent) => void;
  onDragEnd: () => void;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const headingId = `side-panel-section-${id}`;
  return (
    <section aria-labelledby={headingId} data-section-id={id} className="relative flex flex-col pt-2">
      {dropLine ? <DropLine className="top-0.5" /> : null}
      <div
        draggable
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        className={cn(
          "group/section-header mx-2 flex h-7 shrink-0 pointer-coarse:h-11 items-center gap-0.5 rounded-sm pr-0.5 pl-1.5 hover:bg-sidebar-accent",
          menuOpen && "bg-sidebar-accent",
        )}
      >
        <button
          type="button"
          id={headingId}
          aria-expanded={!collapsed}
          onClick={onToggle}
          className="flex h-full min-w-0 items-center gap-1 rounded-sm text-left text-xs font-medium text-muted-foreground outline-none focus-visible:text-foreground"
        >
          <span className="truncate">{label}</span>
          {labelIcon}
          <HugeiconsIcon
            icon={collapsed ? ArrowRight01Icon : ArrowDown01Icon}
            strokeWidth={2}
            aria-hidden
            className={cn(
              "size-3 shrink-0",
              !collapsed && !menuOpen && "opacity-0 group-hover/section-header:opacity-100 group-focus-within/section-header:opacity-100",
            )}
          />
        </button>
        <span className="flex-1" />
        {dot ? <span role="img" aria-label="Something new" className="mr-1.5 size-1.5 shrink-0 rounded-full bg-primary" /> : null}
        <span
          className={cn(
            "flex items-center gap-0.5",
            !menuOpen && "opacity-0 group-hover/section-header:opacity-100 group-focus-within/section-header:opacity-100",
          )}
        >
          {headerActions.map((action) => (
            <Tooltip key={action.label}>
              <TooltipTrigger
                render={<Button variant="ghost" size="icon-sm" aria-label={action.label} disabled={action.disabled} onClick={action.onSelect} />}
              >
                {action.icon}
              </TooltipTrigger>
              <TooltipContent>{action.label}</TooltipContent>
            </Tooltip>
          ))}
          {newItem ? (
            <Tooltip>
              <TooltipTrigger
                render={<Button variant="ghost" size="icon-sm" aria-label={newItem.label} disabled={newItem.disabled} onClick={newItem.onSelect} />}
              >
                {newItem.icon ?? <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} />}
              </TooltipTrigger>
              <TooltipContent>{newItem.label}</TooltipContent>
            </Tooltip>
          ) : null}
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${label} options`} />}>
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={onToggle}>{collapsed ? "Expand section" : "Collapse section"}</DropdownMenuItem>
              <DropdownMenuItem disabled={first} onClick={() => onMove(-1)}>
                Move up
              </DropdownMenuItem>
              <DropdownMenuItem disabled={last} onClick={() => onMove(1)}>
                Move down
              </DropdownMenuItem>
              {sectionMenuGroups(newItem, headerActions, menuItems).map((group, index) => (
                <Fragment key={index}>
                  <DropdownMenuSeparator />
                  {group.map((item) =>
                    item.checked === undefined ? (
                      <DropdownMenuItem key={item.label} disabled={item.disabled} onClick={item.onSelect}>
                        {item.label}
                      </DropdownMenuItem>
                    ) : (
                      // No icons in this menu, so the setting starts where the other items do; its check stays at the right.
                      <DropdownMenuCheckboxItem
                        key={item.label}
                        disabled={item.disabled}
                        checked={item.checked}
                        onCheckedChange={() => item.onSelect()}
                        className="not-has-[>svg]:pl-1.5"
                      >
                        {item.label}
                      </DropdownMenuCheckboxItem>
                    ),
                  )}
                </Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
      {collapsed ? null : <div>{children}</div>}
    </section>
  );
}

/** Where a dragged section lands: a primary line with a small ring at its start. */
export function DropLine({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-x-2 z-10 flex items-center", className)}>
      <span className="size-1.5 shrink-0 rounded-full border-[1.5px] border-primary bg-sidebar" />
      <span className="h-0.5 flex-1 bg-primary" />
    </div>
  );
}

/**
 * A section's own ··· items after Collapse section, Move up and Move down, in groups split by a line
 * (the founder, 2026-12-13): what makes something new (New file, New folder, New team folder, New
 * page, New chat), then what changes the view (Collapse all folders), then the rest (Open Chats
 * page), then settings that are on or off (Show hidden files). Empty groups are left out.
 */
export function sectionMenuGroups(
  newItem: SectionMenuItem | null,
  headerActions: readonly SectionMenuItem[],
  menuItems: readonly SectionMenuItem[],
): SectionMenuItem[][] {
  const all: SectionMenuItem[] = [...(newItem ? [{ ...newItem, group: "new" as const }] : []), ...headerActions, ...menuItems];
  const plain = all.filter((item) => item.checked === undefined);
  return [
    plain.filter((item) => item.group === "new"),
    plain.filter((item) => item.group === "view"),
    plain.filter((item) => !item.group),
    all.filter((item) => item.checked !== undefined),
  ].filter((group) => group.length > 0);
}
