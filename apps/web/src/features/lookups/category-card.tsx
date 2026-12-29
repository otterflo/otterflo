import { Link } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { ConnectCard } from "@otterflo/ui/components/connect-card";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useView } from "@/lib/theme/view";
import { useSetCategory } from "./api";
import { CategoryTile } from "./category-icons";
import { centsLabel, lookupsCount, moneyLabel, offLine, usableLine } from "./format";
import { lookupsAt } from "./routes";
import type { LookupCategory } from "./types";

export interface LookupCategoryCardProps {
  category: LookupCategory;
  /** One line also with More detail, where it stands among apps. */
  compact?: boolean;
  /** Who may turn on what is off; the active workspace's role when left out. */
  canManage?: boolean;
  /** Turns it on. The card does it itself when left out. */
  onTurnOn?: () => void;
  className?: string;
}

/**
 * A category of lookups, one of `ConnectCards`: how many of its lookups agents can use, or who turned it
 * off. A click opens it, and whoever may can turn it on again right here. With More detail it also says
 * the lowest price and what it cost this month.
 */
export function LookupCategoryCard({ category, compact = false, canManage, onTurnOn, className }: LookupCategoryCardProps) {
  const detailed = useView() === "detailed" && !compact;
  const soon = category.status === "coming_soon";
  // With every lookup of it off, its own switch is still on: there is nothing to turn on here.
  const off = !soon && !category.on;
  const words = soon ? `${lookupsCount(category.lookups)} to come` : off ? offLine(category) : usableLine(category);
  return (
    <ConnectCard
      data-status={category.status}
      picture={<CategoryTile category={category.id} off={off || soon} />}
      name={category.title}
      lines={detailed && !soon && !off ? 2 : 1}
      line={
        detailed && !soon && !off ? (
          <>
            <span className="block truncate">{category.fromMicros === null ? words : `${words} · from ${centsLabel(category.fromMicros)}`}</span>
            <span className="block truncate tabular-nums">{moneyLabel(category.monthCents)} this month</span>
          </>
        ) : (
          words
        )
      }
      state={soon ? <Tag tone="gray">Coming soon</Tag> : null}
      action={off ? <TurnOn category={category} canManage={canManage} onTurnOn={onTurnOn} /> : null}
      render={<Link {...lookupsAt.category(category.id)} />}
      className={className}
    />
  );
}

function TurnOn({ category, canManage, onTurnOn }: Pick<LookupCategoryCardProps, "category" | "canManage" | "onTurnOn">) {
  if (onTurnOn) return canManage === false ? null : <TurnOnButton title={category.title} onClick={onTurnOn} />;
  return <TurnOnHere category={category} canManage={canManage} />;
}

function TurnOnHere({ category, canManage }: Pick<LookupCategoryCardProps, "category" | "canManage">) {
  const { workspace, me } = useActiveWorkspace();
  const set = useSetCategory(workspace.id, { userId: me.user.id, name: me.user.name ?? "" });
  if (!(canManage ?? workspace.role !== "member")) return null;
  return (
    <TurnOnButton
      title={category.title}
      onClick={() => set.mutate({ category: category.id, on: true }, { onError: () => toast.error(`Couldn't turn ${category.title} on. Try again.`) })}
    />
  );
}

function TurnOnButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <Button size="sm" variant="outline" aria-label={`Turn ${title} on`} onClick={onClick}>
      Turn on
    </Button>
  );
}
