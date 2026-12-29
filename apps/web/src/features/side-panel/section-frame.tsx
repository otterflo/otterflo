import { Fragment, type DragEvent, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { PanelHeading, RowButton } from "@otterflo/ui/components/panel-row";
import { Add01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { SectionMenuItem } from "./registry";

/** What a dragged section carries: its id. */
export const SECTION_DRAG_TYPE = "application/x-otterflo-section";

/**
 * A side panel section: its quiet name, and on hover or keyboard focus a chevron, its own buttons and
 * its ··· menu (Collapse, Move up, Move down, and its own new item). Clicking the name collapses or
 * opens it; dragging the name moves the whole section. Collapsed, it keeps its place and shows a
 * primary dot when something new arrives inside.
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
  action,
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
  /** A dragged section would land right before this one: the blue line shows at its top. */
  dropLine: boolean;
  /** At the end of the name's line, always there: See all. */
  action?: ReactNode;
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
  const headingId = `side-panel-section-${id}`;
  const news = dot ? <span role="img" aria-label="Something new" className="mx-1 size-1.5 shrink-0 rounded-full bg-primary" /> : null;
  return (
    <section aria-labelledby={headingId} data-section-id={id} className="relative flex flex-col">
      {dropLine ? <DropLine className="top-2" /> : null}
      <PanelHeading
        id={headingId}
        open={!collapsed}
        onToggle={onToggle}
        draggable
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        action={
          news || action ? (
            <>
              {news}
              {action}
            </>
          ) : undefined
        }
        menu={
          <>
            {headerActions.map((each) => (
              <RowButton key={each.label} label={each.label} icon={each.icon} disabled={each.disabled} onClick={each.onSelect} />
            ))}
            {newItem ? <RowButton label={newItem.label} icon={newItem.icon ?? Add01Icon} disabled={newItem.disabled} onClick={newItem.onSelect} /> : null}
            <DropdownMenu>
              <DropdownMenuTrigger render={<RowButton label={`${label} options`} />} />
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
          </>
        }
        // The panel may say how far its sections stand apart; the first one keeps its distance from what is above them.
        className={cn("mx-2", !first && "pt-(--section-gap,18px)")}
      >
        {label}
        {labelIcon ? <span className="ml-1 inline-flex align-[-1px]">{labelIcon}</span> : null}
      </PanelHeading>
      {collapsed ? null : <div>{children}</div>}
    </section>
  );
}

/** Where a dragged section lands: a blue line with a small ring at its start. */
export function DropLine({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-x-2 z-10 flex items-center", className)}>
      <span className="size-1.5 shrink-0 rounded-full border-[1.5px] border-link bg-sidebar" />
      <span className="h-0.5 flex-1 bg-link" />
    </div>
  );
}

/**
 * A section's own ··· items after Collapse section, Move up and Move down, in groups split by a line
 * (the founder, 2026-12-13): what makes something new (New file, New folder, New team folder, New
 * page, New chat), then what changes the view (Collapse all folders), then everything else, then
 * settings that are on or off (Show hidden files). Empty groups are left out.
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
