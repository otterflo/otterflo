import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { ArrowRight01Icon, HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at, type Target } from "@/lib/links";
import { PageHeader } from "@/features/tasks/task-bits";

/*
 * The pieces the Plugins section's browse pages share (P12 to P17): the breadcrumb, the full-width
 * body, the All / Connected (or Added) tabs, the search box, section titles, card grids and their
 * loading cards. The Plugins page (Discover, renamed 2026-12-19), an app's page and Skills use them.
 */

export const sectionTitle = "text-[15px] leading-[22px] font-semibold text-foreground";
export const cardGrid = "grid min-w-0 grid-cols-1 gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3";

/**
 * The Plugins section's breadcrumb: "Plugins" on the Plugins page itself, else Plugins › the page
 * (› an app, › Skills). Each crumb before the last opens its page.
 */
export function PluginsCrumbs({ trail = [] }: { trail?: ReadonlyArray<{ label: string; target?: Target }> }) {
  const crumbs: Array<{ label: string; target?: Target }> = [{ label: "Plugins", target: at.plugins() }, ...trail];
  return (
    <PageHeader>
      {crumbs.map((crumb, index) => {
        const last = index === crumbs.length - 1;
        return (
          <Fragment key={`${index}:${crumb.label}`}>
            {index > 0 ? <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : null}
            {last || !crumb.target ? (
              <span className="truncate text-sm text-foreground" aria-current={last ? "page" : undefined}>
                {crumb.label}
              </span>
            ) : (
              <Link {...crumb.target} search={{}} className="shrink-0 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
                {crumb.label}
              </Link>
            )}
          </Fragment>
        );
      })}
    </PageHeader>
  );
}

/** A browse page: full width, 32px sides, the header and its rows 20px apart (P12 to P17). */
export function DiscoverBody({ children }: { children: ReactNode }) {
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="flex w-full min-w-0 flex-col gap-5 px-4 pt-6 pb-12 @lg:px-8">{children}</div>
    </div>
  );
}

/** The page's title, its line, and its button at the right (P12, P16, P17). */
export function BrowseHeader({ title, description, action }: { title: string; description: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex items-end gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h1 className="text-[26px] leading-8 font-semibold tracking-[-0.02em] text-foreground">{title}</h1>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {action ? <span className="shrink-0 self-center">{action}</span> : null}
    </header>
  );
}

/** A tab under the header: its name, and its count in gray; the selected one is underlined in blue, never bolder. */
export function TabLink({ label, count, selected, onSelect }: { label: string; count: number | null; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-current={selected ? "page" : undefined}
      onClick={onSelect}
      className={cn("flex items-center gap-1.5 self-stretch border-b-2 outline-none focus-visible:text-foreground", selected ? "border-primary" : "border-transparent")}
    >
      <span className={cn("text-sm font-medium", selected ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>{label}</span>
      {count === null ? null : <span className="text-xs text-muted-foreground tabular-nums">{count.toLocaleString("en-US")}</span>}
    </button>
  );
}

/** The tabs' row: the tabs, then the search box at the right, over one line. */
export function TabsRow({ children }: { children: ReactNode }) {
  return <div className="flex h-10 shrink-0 items-center gap-5 border-b border-border">{children}</div>;
}

export function SearchField({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (next: string) => void }) {
  return (
    <>
      <span className="flex-1" />
      <label className="flex h-7 w-[260px] min-w-0 shrink items-center gap-1.5 rounded-md border border-border px-2 focus-within:border-border-focus">
        <HugeiconsIcon icon={Search01Icon} strokeWidth={1.8} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          type="search"
          aria-label={label}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
        />
      </label>
    </>
  );
}

export function CardSkeletons({ count, compact = false }: { count: number; compact?: boolean }) {
  return (
    <div aria-busy="true" className={cardGrid}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={cn("flex items-center gap-2.5 rounded-[10px] border border-border p-3.5", compact ? "h-14" : "h-[92px]")}>
          <Skeleton className="size-8 rounded-md" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}
