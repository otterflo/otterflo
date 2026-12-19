import { Link } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useSetCategory } from "./api";
import { CategoryTile } from "./category-icons";
import { categoryLine, moneyLabel, offLine, onLine } from "./format";
import { StatusBadge } from "./lookup-bits";
import { PlatformLogos } from "./platform-logos";
import { lookupsAt } from "./routes";
import type { LookupCategory } from "./types";

export interface LookupCategoryCardProps {
  category: LookupCategory;
  /** Discover's smaller card (P12): no logos or spend, the status in a line. */
  compact?: boolean;
  /** Who may turn an inactive category on; the active workspace's role when left out. */
  canManage?: boolean;
  /** Turn on, for an inactive category; the card turns it on itself when left out. */
  onTurnOn?: () => void;
  className?: string;
}

/**
 * A category of lookups (P9's box, P12's compact card): its icon on its tint, Active, Inactive or
 * Coming soon, how many lookups and from what price, its platforms, how many are on and this
 * month's spend. The whole card opens the category; an inactive one offers Turn on to managers.
 */
export function LookupCategoryCard({ category, compact = false, canManage, onTurnOn, className }: LookupCategoryCardProps) {
  const off = category.status === "off";
  const soon = category.status === "coming_soon";
  const turnOn = off ? <TurnOn category={category} canManage={canManage} onTurnOn={onTurnOn} compact={compact} /> : null;
  const title = (
    <Link
      {...lookupsAt.category(category.id)}
      className={cn(
        "truncate font-semibold outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:underline",
        compact ? "text-sm leading-5" : "text-[15px] leading-[22px]",
        off || soon ? "text-muted-foreground" : "text-foreground",
      )}
    >
      {category.title}
    </Link>
  );

  if (compact) {
    return (
      <article
        data-slot="lookup-category-card"
        data-status={category.status}
        className={cn("relative flex min-w-0 flex-col gap-3 rounded-[10px] border border-border bg-card p-3.5 transition-colors hover:border-border-focus", className)}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <CategoryTile category={category.id} off={off || soon} size="sm" />
          <div className="flex min-w-0 flex-col">
            <span className="flex min-w-0 pr-14">{title}</span>
            <span className="truncate text-xs text-muted-foreground">{categoryLine(category)}</span>
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs whitespace-nowrap">
          {category.status === "active" ? (
            <>
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />
              <span className="font-medium text-success">Active</span>
              <span className="text-muted-foreground">· {onLine(category.lookupsOn, category.lookups)}</span>
            </>
          ) : off ? (
            <>
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[#9AA1AE]" />
              <span className="font-medium text-muted-foreground">Inactive</span>
              {turnOn}
            </>
          ) : (
            <span className="font-medium text-muted-foreground">Coming soon</span>
          )}
        </div>
        <span
          className={cn(
            "absolute top-3 right-3 rounded-[4px] px-[5px] text-[11px] leading-4 font-medium",
            category.status === "active" ? "bg-tint text-primary" : "bg-subtle text-muted-foreground",
          )}
        >
          Built-in
        </span>
      </article>
    );
  }

  return (
    <article
      data-slot="lookup-category-card"
      data-status={category.status}
      className={cn("relative flex min-w-0 flex-col gap-3.5 rounded-xl border border-border bg-card p-4 transition-colors hover:border-border-focus", className)}
    >
      <div className="flex items-start justify-between">
        <CategoryTile category={category.id} off={off || soon} />
        <StatusBadge status={category.status} />
      </div>
      <div className="flex min-w-0 flex-col gap-0.5">
        {title}
        <span className="text-xs text-muted-foreground">{categoryLine(category)}</span>
      </div>
      <div className={cn("flex h-[18px] min-w-0 items-center gap-1", (off || soon) && "opacity-50")}>
        {category.platforms.length ? <PlatformLogos platforms={category.platforms} max={6} size={18} /> : null}
        {category.platformsNote ? <span className={cn("truncate text-xs text-muted-foreground", category.platforms.length && "pl-1")}>{category.platformsNote}</span> : null}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border pt-3 text-xs">
        {off ? (
          <>
            <span className="truncate text-muted-foreground">{offLine(category)}</span>
            {turnOn}
          </>
        ) : soon ? (
          <span className="text-muted-foreground">{category.lookups === 1 ? "Not available yet" : "None available yet"}</span>
        ) : (
          <>
            <span className="text-muted-foreground">{onLine(category.lookupsOn, category.lookups)}</span>
            <span className="text-foreground tabular-nums">{moneyLabel(category.monthCents)} this month</span>
          </>
        )}
      </div>
    </article>
  );
}

/** "Turn on", above the card's link so it doesn't open the category. */
function TurnOn({ category, canManage, onTurnOn, compact }: { category: LookupCategory; canManage?: boolean; onTurnOn?: () => void; compact: boolean }) {
  if (onTurnOn) {
    return canManage === false ? null : <TurnOnButton compact={compact} onClick={onTurnOn} />;
  }
  return <TurnOnFromWorkspace category={category} canManage={canManage} compact={compact} />;
}

function TurnOnFromWorkspace({ category, canManage, compact }: { category: LookupCategory; canManage?: boolean; compact: boolean }) {
  const { workspace, me } = useActiveWorkspace();
  const set = useSetCategory(workspace.id, { userId: me.user.id, name: me.user.name ?? "" });
  if (!(canManage ?? workspace.role !== "member")) return null;
  return (
    <TurnOnButton
      compact={compact}
      onClick={() =>
        set.mutate(
          { category: category.id, on: true },
          { onError: () => toast.error(`Couldn't turn ${category.title} on. Try again.`) },
        )
      }
    />
  );
}

function TurnOnButton({ compact, onClick }: { compact: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="relative z-10 shrink-0 rounded-sm text-xs font-medium text-primary outline-none hover:text-primary-hover focus-visible:text-primary-hover focus-visible:underline"
    >
      {compact ? "· Turn on" : "Turn on"}
    </button>
  );
}
