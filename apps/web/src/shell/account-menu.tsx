import { useNavigate } from "@tanstack/react-router";
import { useTheme } from "next-themes";
import { useEffect } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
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
import { formatShortcut, type ShortcutPlatform } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { useSignOut } from "@/lib/api/queries";
import type { WorkspaceSummary } from "@/lib/api/types";
import { initials, roleLabel, useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, pathIn, workspaceUrlPrefix } from "@/lib/links";
import { WorkspaceAvatar } from "./workspace-avatar";

/*
 * The workspace square at the bottom of the activity bar (Paper "Web app · Account and help",
 * W75, W77b): one menu, opening upward to the right, for switching workspaces, the workspace's
 * own settings, and the person's account, settings, theme and sign out.
 */

const THEMES = [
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

export function AccountMenu() {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const signOut = useSignOut();
  const { theme = "system", setTheme } = useTheme();
  const platform = useKbdPlatform();

  // Each workspace is its own address (contracts/web-addresses.md): switching opens its home, in
  // this tab. The frame keeps Better Auth's active workspace in step.
  function switchTo(target: WorkspaceSummary) {
    if (target.id === workspace.id) return;
    void navigate({ to: pathIn(target.slug, at.home()), search: {} });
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
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              aria-label={`${workspace.name}: workspaces and account`}
              className="flex size-8 items-center justify-center rounded-md transition-colors outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent aria-expanded:bg-sidebar-accent"
            />
          }
        >
          {/* 24px in the bar's 32px slot, beside its 22px icons, with the same gray on hover. */}
          <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={24} />
        </TooltipTrigger>
        <TooltipContent side="right">{workspace.name}</TooltipContent>
      </Tooltip>
      {/* One grid for every row: 26px high, a 16px slot for the icon, logo or avatar, and labels in one column. */}
      <DropdownMenuContent side="right" align="end" sideOffset={8} className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {me.workspaces.map((item, index) => {
            const current = item.id === workspace.id;
            return (
              // The address is in the row's tooltip (W91b), so the rows stay 26px and on one line.
              <Tooltip key={item.id}>
                <TooltipTrigger render={<DropdownMenuItem onClick={() => switchTo(item)} />}>
                  <WorkspaceAvatar name={item.name} logo={item.logo} color={item.color} size={16} />
                  <span className={cn("min-w-0 truncate", current && "font-medium")}>{item.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{roleLabel(item.role)}</span>
                  {current ? (
                    <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-label="Current workspace" className="ml-auto text-foreground" />
                  ) : platform === "mac" && index < 9 ? (
                    <DropdownMenuShortcut>⌃{index + 1}</DropdownMenuShortcut>
                  ) : null}
                </TooltipTrigger>
                <TooltipContent side="right">
                  {workspaceUrlPrefix()}
                  {item.slug}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void navigate({ to: "/workspaces/new", search: {} })}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
          New workspace
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void navigate(at.settings("workspace"))}>
          <HugeiconsIcon icon={PreferenceHorizontalIcon} strokeWidth={1.5} />
          Workspace settings
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void navigate(at.settings("members"))}>
          <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.5} />
          Invite people
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <div className="flex h-[26px] items-center gap-2 pr-2 pl-1.5 text-sm">
          <Avatar size="2xs">
            {me.user.image ? <AvatarImage src={me.user.image} alt="" /> : null}
            <AvatarFallback>{initials(name)}</AvatarFallback>
          </Avatar>
          <span className="min-w-0 shrink-0 truncate font-medium">{me.user.name || me.user.email}</span>
          {me.user.name ? <span className="min-w-0 truncate text-xs text-muted-foreground">{me.user.email}</span> : null}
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
        <div className="flex h-[26px] items-center gap-2 pr-2 pl-1.5 text-sm">
          <HugeiconsIcon icon={Sun03Icon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" />
          <span className="flex-1">Theme</span>
          <div role="radiogroup" aria-label="Theme" className="flex h-5 items-center rounded-[5px] bg-muted p-0.5">
            {THEMES.map((item) => (
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={theme === item.value}
                onClick={() => setTheme(item.value)}
                className="h-4 rounded-[3px] px-1.5 text-[11px] leading-4 text-muted-foreground outline-none hover:text-foreground focus-visible:bg-accent aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-xs"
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
