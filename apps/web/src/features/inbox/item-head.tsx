import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuGroup, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Crumbs, HeaderButton, HeaderTime } from "@otterflo/ui/components/page-header";
import { AiChat02Icon, ArrowUpRight01Icon, HugeiconsIcon, Settings02Icon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { momentTitle, pageTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { PageTop } from "@/shell/page-top";
import type { InboxEntry } from "./inbox-list";
import type { InboxCrumb } from "./rows";
import { useLead } from "./use-lead";

const iconOf = (icon: NonNullable<InboxCrumb["icon"]>): ReactNode =>
  typeof icon === "string" ? <ColorIcon name={icon} size={16} /> : <ProviderTile provider={icon.provider} name={icon.name} size={16} />;

/** The page's top row with nothing open. */
export const InboxHead = () => (
  <PageTop>
    <Crumbs items={[{ icon: <ColorIcon name="inbox" size={16} />, label: "Inbox" }]} />
  </PageTop>
);

/** The open item's top row: where it came from, when it was asked, and what else there is to do about it. */
export function ItemHead({
  entry,
  where = null,
  onAsk = null,
  children,
}: {
  entry: InboxEntry;
  /** "2 of 5", while the list isn't beside it. */
  where?: string | null;
  onAsk?: (() => void) | null;
  /** What this page has for it besides. */
  children?: ReactNode;
}) {
  const { me, workspace } = useActiveWorkspace();
  const leads = useLead();
  const now = useNow();
  const { kind, item, line, at } = entry;
  const place = kind.place?.(item);
  const why = kind.why?.(item, { admin: workspace.role !== "member", id: me.user.id });
  const crumbs = kind.crumbs(item, line).map(({ label, icon, leads: lead }) => ({
    label,
    icon: icon ? iconOf(icon) : undefined,
    ...(!lead ? {} : "item" in lead ? { onClick: () => leads(lead) } : { render: <Link {...lead.target} search={lead.search ?? {}} /> }),
  }));
  return (
    <PageTop
      actions={
        <>
          {where ? <span className="text-sm whitespace-nowrap text-muted-foreground tabular-nums">{where}</span> : null}
          {at ? <HeaderTime time={pageTime(at, now)} label={momentTitle(at, now)} /> : null}
          {children}
          {place || why || onAsk ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<HeaderButton label="More" />} />
              <DropdownMenuContent align="end" className="w-60">
                {onAsk ? (
                  <DropdownMenuItem onClick={onAsk}>
                    <HugeiconsIcon icon={AiChat02Icon} strokeWidth={1.5} aria-hidden />
                    Ask about this
                  </DropdownMenuItem>
                ) : null}
                {place ? (
                  <DropdownMenuItem onClick={() => leads(place)}>
                    <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} aria-hidden />
                    {place.label}
                  </DropdownMenuItem>
                ) : null}
                {why ? (
                  <>
                    {place || onAsk ? <DropdownMenuSeparator /> : null}
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="text-pretty whitespace-normal">{why.words}</DropdownMenuLabel>
                      {why.rules ? (
                        <DropdownMenuItem render={<Link {...why.rules.target} search={why.rules.search ?? {}} />}>
                          <HugeiconsIcon icon={Settings02Icon} strokeWidth={1.5} aria-hidden />
                          {why.rules.label}
                        </DropdownMenuItem>
                      ) : null}
                    </DropdownMenuGroup>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </>
      }
    >
      <Crumbs items={crumbs} />
    </PageTop>
  );
}
