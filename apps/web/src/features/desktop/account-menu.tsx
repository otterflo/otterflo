import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Add01Icon,
  HugeiconsIcon,
  LaptopIcon,
  Login01Icon,
  Logout01Icon,
  MoreHorizontalIcon,
  Settings01Icon,
  SlidersHorizontalIcon,
  Tick02Icon,
  UserCircleIcon,
} from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import type { WorkspaceSummary } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { workspaceShortcutIndex } from "@/shell/account-menu";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { accountInitials, afterSignOut, menuGroups, rowForShortcut, staysSignedIn, switchPlan, type MenuRow } from "./accounts";
import { bridgeErrorMessage, type DesktopAccount } from "./bridge";
import { signOutLine } from "./platform";
import { useBridge, useDesktopAccounts, useDesktopDrives, useDesktopPlatform } from "./queries";
import { addAccount as addAccountInBrowser } from "./sign-in";
import { markSwitching } from "./switching";

/** Avatar tints per account, in the order they were added (D11: indigo, then green). */
const ACCOUNT_TINTS = ["bg-tint text-tint-foreground", "bg-success/15 text-success", "bg-agent-tint text-agent-foreground", "bg-muted text-muted-foreground"];

/** The active account alone, from `/v1/me`, until the bridge answers. */
function fallbackAccounts(me: ReturnType<typeof useActiveWorkspace>["me"]): DesktopAccount[] {
  return [
    {
      userId: me.user.id,
      name: me.user.name,
      email: me.user.email,
      image: me.user.image ?? null,
      active: true,
      needsSignIn: false,
      workspaces: me.workspaces.map((ws: WorkspaceSummary) => ({ id: ws.id, name: ws.name, slug: ws.slug, role: ws.role, logo: ws.logo, color: ws.color })),
    },
  ];
}

/**
 * The workspace square's menu in the Otterflo app (D11): every signed-in account with its
 * workspaces, ⌃1–⌃9 across them, Add another account, the workspace's settings, the drives on
 * this computer, and signing one account out while the others stay.
 */
export function DesktopAccountMenu() {
  const { me, workspace } = useActiveWorkspace();
  const bridge = useBridge();
  const navigate = useNavigate();
  const platform = useKbdPlatform();
  const accountsQuery = useDesktopAccounts();
  const drives = useDesktopDrives();
  const desktop = useDesktopPlatform();
  const [signingOut, setSigningOut] = useState<DesktopAccount | null>(null);
  const [busy, setBusy] = useState(false);

  const accounts = accountsQuery.data?.length ? accountsQuery.data : fallbackAccounts(me);
  const groups = menuGroups(accounts, workspace.id);
  const active = accounts.find((account) => account.active) ?? accounts[0]!;
  const driveCount = drives.data?.filter((drive) => drive.on).length ?? 0;

  async function open(row: MenuRow) {
    if (row.current) return;
    const plan = switchPlan(accounts, row);
    if (!plan.switchTo) {
      void navigate({ to: plan.path, search: {} });
      return;
    }
    try {
      markSwitching();
      await bridge.switchAccount(plan.switchTo);
      // Another account: a fresh page, so nothing of the last account's stays in memory.
      window.location.assign(plan.path);
    } catch (error) {
      toast.error(bridgeErrorMessage(error));
    }
  }

  async function addAccount() {
    const added = await addAccountInBrowser(bridge, { announce: true });
    if (!added) return;
    markSwitching();
    const first = added.workspaces[0];
    window.location.assign(first ? switchPlan(accounts, { account: added, workspace: first }).path : "/");
  }

  async function signOut(account: DesktopAccount) {
    setBusy(true);
    try {
      markSwitching();
      await bridge.signOut(account.userId);
      window.location.assign(afterSignOut(accounts, account.userId));
    } catch (error) {
      setBusy(false);
      toast.error(bridgeErrorMessage(error));
    }
  }

  // ⌃1–⌃9 open workspaces in the menu's order, across accounts.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const index = workspaceShortcutIndex(event, platform);
      const row = index === null ? undefined : rowForShortcut(groups, index);
      if (!row) return;
      event.preventDefault();
      void open(row);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const others = staysSignedIn(accounts, active.userId);
  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                aria-label={`${workspace.name}: workspaces and accounts`}
                className="flex size-8 items-center justify-center rounded-md transition-colors outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent aria-expanded:bg-sidebar-accent"
              />
            }
          >
            <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={24} />
          </TooltipTrigger>
          <TooltipContent side="right">{workspace.name}</TooltipContent>
        </Tooltip>
        {/* D11: 300 wide, every row 26 high. */}
        <DropdownMenuContent side="right" align="end" sideOffset={8} className="w-[300px]">
          {groups.map((group, groupIndex) => (
            <DropdownMenuGroup key={group.account.userId} aria-label={group.account.email}>
              {groupIndex > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="text-xs font-medium text-muted-foreground [&>svg:last-child]:hidden">
                  <span
                    aria-hidden
                    className={cn(
                      "inline-flex size-[18px] shrink-0 items-center justify-center rounded-full text-[8px] leading-[10px] font-bold",
                      ACCOUNT_TINTS[groupIndex % ACCOUNT_TINTS.length],
                    )}
                  >
                    {accountInitials(group.account)}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{group.account.email}</span>
                  {group.account.needsSignIn ? <span className="shrink-0 text-2xs text-warning">Signed out</span> : null}
                  <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} aria-label="Account actions" className="size-3.5" />
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-56">
                  {group.account.needsSignIn ? (
                    <DropdownMenuItem onClick={() => void addAccount()}>
                      <HugeiconsIcon icon={Login01Icon} strokeWidth={1.5} />
                      Sign in again
                    </DropdownMenuItem>
                  ) : null}
                  {group.account.active ? (
                    <DropdownMenuItem onClick={() => void navigate(at.settings("account"))}>
                      <HugeiconsIcon icon={UserCircleIcon} strokeWidth={1.5} />
                      Account and profile
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onClick={() => setSigningOut(group.account)}>
                    <HugeiconsIcon icon={Logout01Icon} strokeWidth={1.5} />
                    <span className="truncate">Sign out of {group.account.email}</span>
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              {group.rows.map((row) => (
                <DropdownMenuItem key={`${row.account.userId}.${row.workspace.id}`} onClick={() => void open(row)}>
                  <WorkspaceAvatar
                    name={row.workspace.name}
                    logo={row.workspace.logo}
                    color={row.workspace.color}
                    size={16}
                    className="size-[18px] rounded-[5px] text-[10px] leading-3"
                  />
                  <span className="min-w-0 flex-1 truncate">{row.workspace.name}</span>
                  {row.current ? (
                    <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-label="Current workspace" className="size-3.5 text-foreground" />
                  ) : null}
                  {platform === "mac" && row.shortcut !== null ? (
                    <DropdownMenuShortcut className="w-[22px] text-right">⌃{row.shortcut + 1}</DropdownMenuShortcut>
                  ) : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          ))}
          <DropdownMenuItem onClick={() => void addAccount()}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
            Add another account…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => void navigate(at.settings("workspace"))}>
            <HugeiconsIcon icon={SlidersHorizontalIcon} strokeWidth={1.5} />
            Workspace settings
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void navigate(at.drives())}>
            <HugeiconsIcon icon={LaptopIcon} strokeWidth={1.5} />
            {desktop.drives ? "Drives on this computer" : "Folders on this computer"}
            {driveCount ? <DropdownMenuShortcut>{driveCount}</DropdownMenuShortcut> : null}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void navigate(at.settings())}>
            <HugeiconsIcon icon={Settings01Icon} strokeWidth={1.5} />
            Settings
            <DropdownMenuShortcut>{formatShortcut("mod+,", platform)}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setSigningOut(active)}>
            <HugeiconsIcon icon={Logout01Icon} strokeWidth={1.5} />
            <span className="truncate">Sign out of {active.email}</span>
          </DropdownMenuItem>
          {others ? <div className="pr-2 pb-1.5 pl-[31px] text-2xs text-muted-foreground">{others}</div> : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={signingOut !== null} onOpenChange={(open) => (open ? undefined : setSigningOut(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out of {signingOut?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              {signOutLine(desktop, "its")} Changes not yet uploaded finish first.
              {signingOut ? ` ${staysSignedIn(accounts, signingOut.userId) ?? ""}.`.replace(/ \.$/, "") : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" shortcut="mod+enter" disabled={busy} onClick={() => signingOut && void signOut(signingOut)}>
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
