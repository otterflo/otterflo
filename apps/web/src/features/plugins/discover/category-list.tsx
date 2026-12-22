import type { ReactNode } from "react";
import { Add01Icon, HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { CategoryIcon } from "./category-icon";
import type { DiscoverCategory } from "./marketplace";

/**
 * A browse page's categories (P12, P17): "Categories", each row with its line icon, name and count
 * (gray, blue when selected; selecting never changes the weight), then one action under a line
 * (Request an app, Import from GitHub).
 */
export function CategoryNav<T extends string>({
  rows,
  selected,
  onSelect,
  icon,
  action,
}: {
  rows: ReadonlyArray<{ id: T; title: string; count: number }>;
  selected: T;
  onSelect: (category: T) => void;
  /** The row's icon, in its color: gray, or blue when selected. */
  icon: (category: T, selected: boolean) => ReactNode;
  /** The action under the rows, or none. */
  action?: { label: string; icon: IconSvgElement; onClick: () => void } | null;
}) {
  return (
    <nav aria-label="Categories" className="flex w-[216px] shrink-0 flex-col gap-px">
      <span className="px-2.5 pb-1.5 text-[12px] leading-4 font-medium text-muted-foreground">Categories</span>
      {rows.map((row) => {
        const on = row.id === selected;
        return (
          <button
            key={row.id}
            type="button"
            aria-current={on ? "page" : undefined}
            data-category={row.id}
            onClick={() => onSelect(row.id)}
            className={cn(
              "flex h-[30px] shrink-0 items-center gap-2 rounded-md px-2.5 text-left text-xs outline-none",
              on ? "bg-tint text-primary" : "text-foreground hover:bg-sidebar focus-visible:bg-accent",
            )}
          >
            {icon(row.id, on)}
            <span className="min-w-0 flex-1 truncate">{row.title}</span>
            <span className={cn("shrink-0 text-[12px] leading-4 tabular-nums", on ? "text-primary" : "text-muted-foreground")}>{row.count.toLocaleString("en-US")}</span>
          </button>
        );
      })}
      {action ? (
        <>
          <span aria-hidden className="m-2.5 h-px shrink-0 bg-border" />
          <button type="button" onClick={action.onClick} className="flex h-[30px] shrink-0 items-center gap-2 rounded-md px-2.5 text-left text-xs font-medium text-primary outline-none hover:bg-sidebar focus-visible:bg-accent">
            <HugeiconsIcon icon={action.icon} strokeWidth={2} aria-hidden className="size-[13px] shrink-0" />
            {action.label}
          </button>
        </>
      ) : null}
    </nav>
  );
}

/**
 * P12's categories: All apps, Built-in Lookups, each marketplace category with its count, then
 * Request an app where feedback is on (hosted).
 */
export function CategoryList({
  rows,
  selected,
  onSelect,
  onRequestApp,
}: {
  rows: ReadonlyArray<{ id: DiscoverCategory; title: string; count: number }>;
  selected: DiscoverCategory;
  onSelect: (category: DiscoverCategory) => void;
  /** Null hides Request an app (self-hosted servers have no feedback form). */
  onRequestApp: (() => void) | null;
}) {
  return (
    <CategoryNav
      rows={rows}
      selected={selected}
      onSelect={onSelect}
      icon={(category, on) => <CategoryIcon category={category} className={on ? "text-primary" : "text-muted-foreground"} />}
      action={onRequestApp ? { label: "Request an app", icon: Add01Icon, onClick: onRequestApp } : null}
    />
  );
}
