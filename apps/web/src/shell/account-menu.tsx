import { useNavigate } from "@tanstack/react-router";
import { useTheme } from "next-themes";
import { useEffect, useState, type ReactNode } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@otterflo/ui/components/dropdown-menu";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Add01Icon,
  HugeiconsIcon,
  Logout01Icon,
  Settings01Icon,
  PreferenceHorizontalIcon,
  Sun03Icon,
  Tick02Icon,
  UserAdd01Icon,
  UserCircleIcon,
} from "@otterflo/ui/lib/icons";
import { CUT, cutText, showCutText } from "@otterflo/ui/lib/cut-text";
import { formatShortcut, type ShortcutPlatform } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { useSignOut } from "@/lib/api/queries";
import type { WorkspaceSummary } from "@/lib/api/types";
import { initials, roleLabel, useActiveWorkspace } from "@/lib/api/use-workspace";
import { canManageWorkspace } from "@/features/settings/permissions";
import { toInvite } from "@/features/settings/to-invite";
import { at, pathIn, workspaceUrlPrefix } from "@/lib/links";
import { LONG_TOOLTIP, type RowPlace } from "./row-place";
import { useRowMenu } from "./use-row-menu";
import { WorkspaceAvatar } from "./workspace-avatar";
import { WorkspaceMenuContent, WorkspaceMenuItems, WorkspaceMenuList, WorkspaceMenuTrigger } from "./workspace-menu";

/*
 * The workspace menu (Paper "Web app · Account and help", W75, W77b): one menu for how much the
 * pages show, switching workspaces, the workspace's own settings and items (Layout), and the
 * person's account, settings, light or dark, and sign out. It opens from the workspace row under
 * the left menu and the side panel; ./workspace-menu.tsx has what it shares with the Otterflo
 * app's, which lists every account (features/desktop/account-menu.tsx).
 */

const MODES = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
] as const;

/**
 * Which workspace ⌃1–⌃9 switches to, or null. Only on a Mac: elsewhere Ctrl and a digit switch
 * the browser's tabs, which a page can't take over.
 */
export function workspaceShortcutIndex(
  event: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "code">,
  platform: ShortcutPlatform,
): number | null {
  if (platform !== "mac" || !event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  const match = /^Digit([1-9])$/.exec(event.code);
  return match ? Number(match[1]) - 1 : null;
}

export function AccountMenu({ place }: { place: RowPlace }) {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const signOut = useSignOut();
  const { theme = "system", setTheme } = useTheme();
  const platform = useKbdPlatform();
  const menu = useRowMenu();

  // Each workspace is its own address (contracts/web-addresses.md): switching opens its home, in
  // this tab, without the chat beside this workspace's page. The frame keeps Better Auth's active
  // workspace in step.
  function switchTo(target: WorkspaceSummary) {
    if (target.id === workspace.id) return;
    void navigate({ to: pathIn(target.slug, at.home()), search: { chat: undefined } });
  }

  // ⌃1–⌃9 switch workspaces, in the menu's order.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const index = workspaceShortcutIndex(event, platform);
      const target = index === null ? undefined : me.workspaces[index];
      if (!target) return;
      event.preventDefault();
      switchTo(target);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const name = me.user.name || me.user.email;
  return (
    <DropdownMenu {...menu}>
      <WorkspaceMenuTrigger place={place} workspace={workspace} label={`${workspace.name}: workspaces and account`} />
      {/* One grid for every row: a 16px slot for the icon, logo or avatar, and labels in one column. */}
      <WorkspaceMenuContent place={place}>
        <WorkspaceMenuList rows={1 + me.workspaces.length}>
          <DropdownMenuGroup>
            <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
            {me.workspaces.map((item, index) => (
              <WorkspaceItem key={item.id} workspace={item} onClick={() => switchTo(item)}>
                {item.id === workspace.id ? (
                  <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-label="Current workspace" className="ml-auto text-foreground" />
                ) : platform === "mac" && index < 9 ? (
                  <DropdownMenuShortcut>⌃{index + 1}</DropdownMenuShortcut>
                ) : null}
              </WorkspaceItem>
            ))}
          </DropdownMenuGroup>
        </WorkspaceMenuList>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void navigate({ to: "/workspaces/new", search: {} })}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
          New workspace
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void navigate(at.settings("workspace"))}>
          <HugeiconsIcon icon={PreferenceHorizontalIcon} strokeWidth={1.5} />
          Workspace settings
        </DropdownMenuItem>
        {canManageWorkspace(workspace.role) ? (
          <DropdownMenuItem onClick={() => void navigate(toInvite())}>
            <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.5} />
            Invite people
          </DropdownMenuItem>
        ) : null}
        <WorkspaceMenuItems />
        <DropdownMenuSeparator />
        {/* A grid, so the address gives way before the name does. */}
        <div onPointerEnter={showCutText} className="grid h-[30px] grid-cols-[auto_minmax(0,max-content)_minmax(0,1fr)] items-center gap-2 px-2.5 text-sm">
          <Avatar size="2xs">
            {me.user.image ? <AvatarImage src={me.user.image} alt="" /> : null}
            <AvatarFallback>{initials(name)}</AvatarFallback>
          </Avatar>
          <span {...CUT} className="truncate font-medium">
            {name}
          </span>
          {me.user.name ? (
            <span {...CUT} className="truncate text-xs text-muted-foreground">
              {me.user.email}
            </span>
          ) : null}
        </div>
        <DropdownMenuItem onClick={() => void navigate(at.settings("account"))}>
          <HugeiconsIcon icon={UserCircleIcon} strokeWidth={1.5} />
          Account and profile
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void navigate(at.settings())}>
          <HugeiconsIcon icon={Settings01Icon} strokeWidth={1.5} />
          Settings
          <DropdownMenuShortcut>{formatShortcut("mod+,", platform)}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <div className="flex h-[30px] items-center gap-2 px-2.5 text-sm">
          <HugeiconsIcon icon={Sun03Icon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" />
          <span className="flex-1">Mode</span>
          <div role="radiogroup" aria-label="Mode" className="flex h-5 items-center rounded-[5px] bg-subtle p-0.5">
            {MODES.map((item) => (
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={theme === item.value}
                onClick={() => setTheme(item.value)}
                className="h-4 rounded-[3px] px-1.5 text-[11px] leading-4 text-muted-foreground outline-none hover:text-foreground focus-visible:bg-accent aria-checked:bg-segment aria-checked:text-foreground aria-checked:shadow-segment"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() =>
            signOut.mutate(undefined, {
              onSettled: () => void navigate({ to: "/sign-in", search: {} }),
            })
          }
        >
          <HugeiconsIcon icon={Logout01Icon} strokeWidth={1.5} />
          Sign out
        </DropdownMenuItem>
      </WorkspaceMenuContent>
    </DropdownMenu>
  );
}

/**
 * A workspace in the menu. Every row stays on one line: its address is in its tooltip (W91b), under
 * the whole name while the row has no room for that. `children` is what stands at its end.
 */
function WorkspaceItem({ workspace, onClick, children }: { workspace: WorkspaceSummary; onClick: () => void; children: ReactNode }) {
  const [cut, setCut] = useState<string | null>(null);
  return (
    <Tooltip onOpenChange={(open, { trigger }) => (open && trigger ? setCut(cutText(trigger as HTMLElement)) : undefined)}>
      <TooltipTrigger render={<DropdownMenuItem onClick={onClick} />}>
        <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} />
        <span {...CUT} className="min-w-0 truncate">
          {workspace.name}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">{roleLabel(workspace.role)}</span>
        {children}
      </TooltipTrigger>
      <TooltipContent side="right" className={cn(LONG_TOOLTIP, "flex-col items-start gap-0")}>
        {cut ? <span dir="auto">{cut}</span> : null}
        <span className={cut ? "opacity-70" : undefined}>
          {workspaceUrlPrefix()}
          {workspace.slug}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
