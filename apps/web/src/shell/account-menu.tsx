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
import { toast } from "@otterflo/ui/components/sonner";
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
import { useSetActiveWorkspace, useSignOut } from "@/lib/api/queries";
import { initials, roleLabel, useActiveWorkspace } from "@/lib/api/use-workspace";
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
  const setActive = useSetActiveWorkspace();
  const signOut = useSignOut();
  const { theme = "system", setTheme } = useTheme();
  const platform = useKbdPlatform();

  function switchTo(workspaceId: string) {
    if (workspaceId === workspace.id) return;
    setActive.mutate(workspaceId, {
      onSuccess: () => void navigate({ to: "/" }),
      onError: (error) => toast.error("Couldn't switch workspaces", { description: error.message }),
    });
  }

  // ⌃1–⌃9 switch workspaces, in the menu's order.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const index = workspaceShortcutIndex(event, platform);
      const target = index === null ? undefined : me.workspaces[index];
      if (!target) return;
      event.preventDefault();
      switchTo(target.id);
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
              className="group/account flex size-8 items-center justify-center rounded-md outline-none"
            />
          }
        >
          <WorkspaceAvatar
            name={workspace.name}
            logo={workspace.logo}
            color={workspace.color}
            size={32}
            className="transition-[filter] group-hover/account:brightness-90 group-focus-visible/account:brightness-90 group-aria-expanded/account:brightness-90"
          />
        </TooltipTrigger>
        <TooltipContent side="right">{workspace.name}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="right" align="end" sideOffset={8} className="w-[272px]">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {me.workspaces.map((item, index) => {
            const current = item.id === workspace.id;
            return (
              <DropdownMenuItem key={item.id} onClick={() => switchTo(item.id)} className={cn(current && "py-1.5")}>
                <WorkspaceAvatar name={item.name} logo={item.logo} color={item.color} size={current ? 24 : 20} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn("truncate", current && "font-medium")}>{item.name}</span>
                  {current ? <span className="truncate text-xs text-muted-foreground">{roleLabel(item.role)}</span> : null}
                </span>
                {current ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.5} className="text-foreground" /> : null}
                {!current ? <span className="shrink-0 text-xs text-muted-foreground">{roleLabel(item.role)}</span> : null}
                {platform === "mac" && index < 9 ? <DropdownMenuShortcut>⌃{index + 1}</DropdownMenuShortcut> : null}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void navigate({ to: "/workspaces/new" })}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
          New workspace
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void navigate({ to: "/settings/workspace" })}>
          <HugeiconsIcon icon={PreferenceHorizontalIcon} strokeWidth={1.5} />
          Workspace settings
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void navigate({ to: "/settings/members" })}>
          <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.5} />
          Invite people
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <div className="flex items-center gap-2.5 px-1.5 pt-1.5 pb-1">
          <Avatar size="sm">
            {me.user.image ? <AvatarImage src={me.user.image} alt="" /> : null}
            <AvatarFallback>{initials(name)}</AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-medium">{me.user.name}</span>
            <span className="truncate text-xs text-muted-foreground">{me.user.email}</span>
          </div>
        </div>
        <DropdownMenuItem onClick={() => void navigate({ to: "/settings/account" })}>
          <HugeiconsIcon icon={UserCircleIcon} strokeWidth={1.5} />
          Account and profile
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void navigate({ to: "/settings" })}>
          <HugeiconsIcon icon={Settings01Icon} strokeWidth={1.5} />
          Settings
          <DropdownMenuShortcut>{formatShortcut("mod+,", platform)}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <div className="flex h-8 items-center gap-2 px-1.5 text-sm">
          <HugeiconsIcon icon={Sun03Icon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" />
          <span className="flex-1">Theme</span>
          <div role="radiogroup" aria-label="Theme" className="flex rounded-md bg-muted p-0.5">
            {THEMES.map((item) => (
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={theme === item.value}
                onClick={() => setTheme(item.value)}
                className="h-5.5 rounded-[5px] px-1.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:bg-accent aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-xs"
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
