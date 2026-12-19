import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Switch } from "@otterflo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at, type Target } from "@/lib/links";
import { LeadingPanelToggle } from "@/shell/side-panel-header";
import { useLeadingPadding, WindowControlsSlot, windowDragRegion } from "@/shell/window-chrome";
import { lookupsAt } from "./routes";
import type { CategoryStatus } from "./types";

export const MEMBERS_CANT_CHANGE = "Only owners and admins change lookups.";

export interface Crumb {
  label: string;
  target?: Target;
}

/** The page's bar: "Plugins › Lookups › Social media" (P9, P10). */
export function LookupsBar({ crumbs }: { crumbs: Crumb[] }) {
  const leadingPadding = useLeadingPadding(20);
  return (
    <header {...windowDragRegion()} className="flex h-10 shrink-0 items-center gap-2 border-b border-border pr-3" style={{ paddingLeft: leadingPadding }}>
      <LeadingPanelToggle />
      <LookupsCrumbs crumbs={crumbs} />
      <span className="flex-1" />
      <WindowControlsSlot />
    </header>
  );
}

export function LookupsCrumbs({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
      {crumbs.map((crumb, index) => {
        const last = index === crumbs.length - 1;
        return (
          <Fragment key={`${crumb.label}-${index}`}>
            {index > 0 ? <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : null}
            {last || !crumb.target ? (
              <span className={cn("truncate", last ? "text-foreground" : "text-muted-foreground")} aria-current={last ? "page" : undefined}>
                {crumb.label}
              </span>
            ) : (
              <Link {...crumb.target} className="truncate rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline">
                {crumb.label}
              </Link>
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}

export const PLUGINS_CRUMB: Crumb = { label: "Plugins", target: at.plugins() };
export const LOOKUPS_CRUMB: Crumb = { label: "Lookups", target: lookupsAt.page() };

/** A Lookups page: its bar, then its scrolling body. */
export function LookupsFrame({ crumbs, children, narrow = false }: { crumbs: Crumb[]; children: ReactNode; narrow?: boolean }) {
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <LookupsBar crumbs={crumbs} />
      <div className="@container min-h-0 flex-1 overflow-y-auto">
        <div className={cn("mx-auto flex w-full min-w-0 flex-col pb-12", narrow ? "max-w-[960px] gap-7 px-6 pt-8 @3xl:px-8" : "gap-5 px-6 pt-6 @3xl:px-8")}>{children}</div>
      </div>
    </ShortcutScope>
  );
}

/** P9's badge, top right of a category: Active, Inactive, Coming soon. */
export function StatusBadge({ status, className }: { status: CategoryStatus; className?: string }) {
  if (status === "active") {
    return (
      <span className={cn("inline-flex h-5 shrink-0 items-center gap-[5px] rounded-full bg-success/10 px-2 text-xs font-medium text-success", className)}>
        <span aria-hidden className="size-1.5 rounded-full bg-success" />
        Active
      </span>
    );
  }
  return (
    <span className={cn("inline-flex h-5 shrink-0 items-center gap-[5px] rounded-full bg-subtle px-2 text-xs font-medium text-muted-foreground", className)}>
      {status === "off" ? <span aria-hidden className="size-1.5 rounded-full bg-[#9AA1AE]" /> : null}
      {status === "off" ? "Inactive" : "Coming soon"}
    </span>
  );
}

/**
 * A switch owners and admins move. Members see it disabled, with why on hover; a lookup that
 * can't run here is disabled for everyone.
 */
export function LookupSwitch({
  checked,
  onCheckedChange,
  canManage,
  disabled = false,
  label,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  canManage: boolean;
  disabled?: boolean;
  label: string;
  className?: string;
}) {
  const control = <Switch aria-label={label} checked={checked} disabled={disabled || !canManage} onCheckedChange={(next) => onCheckedChange(next)} className={className} />;
  if (canManage || disabled) return control;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>{control}</TooltipTrigger>
      <TooltipContent side="left">{MEMBERS_CANT_CHANGE}</TooltipContent>
    </Tooltip>
  );
}

/** A section's heading: "Team folders  On for everyone by default". */
export function SectionHeading({ title, note, id }: { title: string; note?: ReactNode; id?: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <h2 id={id} className="text-[15px] leading-[22px] font-semibold text-foreground">
        {title}
      </h2>
      {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
    </div>
  );
}
