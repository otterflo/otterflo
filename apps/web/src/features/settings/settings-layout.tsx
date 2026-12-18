import { Link, Outlet } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  Analytics01Icon,
  ArrowLeft01Icon,
  Bookmark01Icon,
  ChartColumnIcon,
  CloudIcon,
  ConnectIcon,
  CpuIcon,
  CreditCardIcon,
  FilterHorizontalIcon,
  Folder01Icon,
  HugeiconsIcon,
  Key01Icon,
  Link01Icon,
  MagicWand01Icon,
  NoteEditIcon,
  SecurityCheckIcon,
  Route01Icon,
  ServerStack01Icon,
  UserCircleIcon,
  UserMultipleIcon,
  VaultIcon,
  Wallet01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { meQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, type SettingsPage } from "@/lib/links";
import { useRunners } from "@/features/runners/api";
import { useDesktopSettingsNav } from "@/features/desktop/settings-nav";
import { cloudLinkQuery } from "@/features/cloud/api";
import { useMachinesOffered } from "@/features/machines/api";
import { gitPreview } from "@/features/github/git-preview";
import { canManageWorkspace } from "./permissions";
import { hasTrafficLights, windowDragRegion } from "@/shell/window-chrome";

export interface NavItem {
  page: SettingsPage;
  label: string;
  icon: IconSvgElement;
  /** A logo in place of the icon (This Mac › Claude Code). */
  logo?: ReactNode;
  /** Shown as open on this page only, not on the pages under it (This Mac › Overview). */
  exact?: boolean;
  /** Shown to owners and admins only (W99: members don't see runners). */
  admins?: boolean;
  /** Shown while the server offers cloud machines (contracts/agent-runs.md). */
  machines?: boolean;
  /** Shown on hosted Otterflo only (Billing: contracts/plans-and-billing.md). */
  hosted?: boolean;
  /** Shown on a self-hosted server only (its Otterflo Cloud link). */
  selfHosted?: boolean;
  /** Shown to the server's admins only (`serverAdmin` in GET /v1/me): the scoreboard. */
  serverAdmins?: boolean;
}

export interface NavGroup {
  label: string | null;
  items: NavItem[];
}

/** The settings pages, in the order of the side navigation (W09, with W22 and W23 under Access). */
export const SETTINGS_NAV: readonly NavGroup[] = [
  {
    label: null,
    items: [
      { page: "account", label: "Account", icon: UserCircleIcon },
      // G5: the person's own sign-ins (contracts/github-accounts.md, "Web"), in development until git parity ships.
      ...(gitPreview() ? [{ page: "connected-accounts", label: "Connected accounts", icon: Link01Icon } as const] : []),
      { page: "runs", label: "Where runs go", icon: Route01Icon },
      { page: "machine", label: "Cloud machine", icon: CloudIcon, machines: true },
    ],
  },
  {
    label: "Workspace",
    items: [
      { page: "workspace", label: "General", icon: FilterHorizontalIcon },
      { page: "members", label: "Members", icon: UserMultipleIcon },
      { page: "teams", label: "Team Folders", icon: Folder01Icon },
    ],
  },
  {
    label: "Access",
    items: [
      { page: "api-keys", label: "API keys and agents", icon: Key01Icon },
      // W120 to W124b (features/plugins).
      { page: "plugins", label: "Plugins", icon: ConnectIcon },
      // W117a–c (features/secrets).
      { page: "secrets", label: "Secrets", icon: VaultIcon },
      { page: "models", label: "Models", icon: CpuIcon },
      { page: "runners", label: "Runners", icon: ServerStack01Icon, admins: true },
      { page: "agent-rules", label: "Agent rules", icon: SecurityCheckIcon },
      { page: "agents", label: "Agent instructions", icon: NoteEditIcon },
      // contracts/memory.md and contracts/skills.md: after Agent instructions, in this order.
      { page: "memory", label: "Memory", icon: Bookmark01Icon },
      { page: "skills", label: "Skills", icon: MagicWand01Icon },
    ],
  },
  // W42 and W43 (features/spend).
  {
    label: "Spend",
    items: [
      { page: "usage", label: "Usage", icon: ChartColumnIcon },
      { page: "budgets", label: "Budgets", icon: Wallet01Icon },
      // features/billing: the workspace's plan, credit and invoices.
      { page: "billing", label: "Billing", icon: CreditCardIcon, hosted: true },
    ],
  },
];

/**
 * Server (W126 to W135b, under Spend): the server's own settings. Otterflo Cloud on a self-hosted server (members see
 * it read only, W130); the scoreboard for the server's admins, hosted Otterflo included. Shown when it has an item.
 */
export const SERVER_NAV: NavGroup = {
  label: "Server",
  items: [
    { page: "otterflo-cloud", label: "Otterflo Cloud", icon: CloudIcon, selfHosted: true },
    { page: "scoreboard", label: "Scoreboard", icon: Analytics01Icon, serverAdmins: true },
  ],
};

/**
 * Settings (W09–W12): a 240 navigation column on the sidebar gray, and the open page, which
 * scrolls on its own and centers an 896 column.
 */
export function SettingsLayout() {
  const { workspace } = useActiveWorkspace();
  const admin = canManageWorkspace(workspace.role);
  // The Runners row counts the workspace's runners (W99); members never ask.
  const runners = useRunners(workspace.id, workspace.role);
  // This Mac (D16), after Account, in the Otterflo app only (features/desktop).
  const desktop = useDesktopSettingsNav();
  const cloud = useQuery(cloudLinkQuery());
  const machines = useMachinesOffered(workspace.id);
  const hosted = cloud.data?.mode === "hosted";
  const selfHosted = cloud.data?.mode === "self_hosted";
  const serverAdmin = useQuery(meQuery()).data?.serverAdmin === true;
  const base = [...SETTINGS_NAV, SERVER_NAV];
  const nav = desktop ? [base[0]!, desktop.group, ...base.slice(1)] : base;
  const visible = (item: NavItem) =>
    (!item.admins || admin) && (!item.machines || machines) && (!item.hosted || hosted) && (!item.selfHosted || selfHosted) && (!item.serverAdmins || serverAdmin);
  const counts: Partial<Record<SettingsPage, number>> = { runners: runners.query.data?.length, ...desktop?.counts };
  return (
    <div className="flex min-h-0 flex-1">
      <nav
        aria-label="Settings"
        className="flex w-60 shrink-0 flex-col gap-px overflow-y-auto border-r border-border bg-sidebar px-2 pt-2.5 pb-4 text-sidebar-foreground"
      >
        {/* In the Mac app the traffic lights sit at the top left, on a row that moves the window. */}
        {hasTrafficLights() ? <div {...windowDragRegion()} aria-hidden className="-mx-2 -mt-2.5 mb-1 h-10 shrink-0" /> : null}
        <Link
          {...at.home()}
          className="flex h-[30px] shrink-0 items-center gap-2 rounded-sm pr-2 pl-1.5 text-xs font-medium text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent focus-visible:text-foreground"
        >
          <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
          <span className="truncate">Back to {workspace.name}</span>
        </Link>
        <div aria-hidden className="h-2.5 shrink-0" />
        {nav.filter((group) => group.items.some(visible)).map((group) => (
          <div
            key={group.label ?? "top"}
            role={group.label ? "group" : undefined}
            aria-label={group.label ?? undefined}
            className="flex flex-col gap-px"
          >
            {group.label ? (
              <div aria-hidden className="pt-3.5 pb-1 pl-2 text-xs font-medium text-muted-foreground">
                {group.label}
              </div>
            ) : null}
            {group.items
              .filter((item) => visible(item))
              .map((item) => (
                <NavLink key={item.page} item={item} count={counts[item.page]} />
              ))}
          </div>
        ))}
      </nav>
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-background">
        <Outlet />
      </main>
    </div>
  );
}

/** A navigation row's look; the open page (`data-status="active"`) is blue on the tint. */
export const SETTINGS_NAV_ROW =
  "group/nav flex h-[30px] shrink-0 items-center gap-2.5 rounded-sm px-2 text-sm text-foreground transition-colors outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent data-[status=active]:bg-tint data-[status=active]:text-selected-foreground data-[status=active]:hover:bg-tint data-[status=active]:focus-visible:bg-tint-hover";

/** A 30 row: a 16px muted icon and 14px text; the open page is blue on the tint. */
function NavLink({ item, count }: { item: NavItem; count?: number }) {
  return (
    <Link
      {...at.settings(item.page)}
      activeOptions={item.exact ? { exact: true } : undefined}
      className={SETTINGS_NAV_ROW}
    >
      {item.logo ?? (
        <HugeiconsIcon
          icon={item.icon}
          strokeWidth={1.5}
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground group-data-[status=active]/nav:text-selected-foreground"
        />
      )}
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {count ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums group-data-[status=active]/nav:text-selected-foreground">{count}</span> : null}
    </Link>
  );
}
