import { useNavigate } from "@tanstack/react-router";
import { useTheme } from "next-themes";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Add01Icon,
  ArrowDown01Icon,
  HugeiconsIcon,
  Logout01Icon,
  Search01Icon,
  Settings01Icon,
  Sun03Icon,
  Tick02Icon,
  UserAdd01Icon,
} from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { useSetActiveWorkspace, useSignOut } from "@/lib/api/queries";
import { initials, roleLabel, useActiveWorkspace } from "@/lib/api/use-workspace";
import { useCommandPalette } from "./command-palette-state";
import { WorkspaceAvatar } from "./workspace-avatar";

/**
 * The title bar (W04): 38 high on the sidebar grey. The workspace switcher at the left, the
 * command search in the middle (⌘K), the user menu at the right.
 */
export function TitleBar() {
  return (
    <header className="flex h-[38px] shrink-0 items-center border-b border-border bg-sidebar pr-2.5 pl-3">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <OtterMark size={20} title="Otterflo" />
        <WorkspaceSwitcher />
      </div>
      <CommandSearch />
      <div className="flex min-w-0 flex-1 items-center justify-end">
        <UserMenu />
      </div>
    </header>
  );
}

function CommandSearch() {
  const palette = useCommandPalette();
  const platform = useKbdPlatform();
  return (
    <button
      type="button"
      onClick={() => palette.open()}
      aria-keyshortcuts={platform === "mac" ? "Meta+K" : "Control+K"}
      className="flex h-7 w-[440px] max-w-[36vw] shrink items-center justify-center gap-2 rounded-md border border-border bg-background px-3 text-sm text-muted-foreground transition-colors outline-none hover:border-border-focus focus-visible:border-border-focus"
    >
      <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">Search files, chats and people</span>
      <span aria-hidden className="text-2xs font-medium">
        {formatShortcut("mod+k", platform)}
      </span>
    </button>
  );
}

function WorkspaceSwitcher() {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const setActive = useSetActiveWorkspace();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex h-7 min-w-0 items-center gap-2 rounded-md border border-border bg-background pr-1.5 pl-[3px] text-foreground transition-colors outline-none hover:bg-accent focus-visible:border-border-focus aria-expanded:bg-accent"
      >
        <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} />
        <span className="truncate text-sm font-semibold">{workspace.name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{roleLabel(workspace.role)}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {me.workspaces.map((item) => (
            <DropdownMenuItem
              key={item.id}
              onClick={() => {
                if (item.id === workspace.id) return;
                setActive.mutate(item.id, {
                  onSuccess: () => void navigate({ to: "/" }),
                  onError: (error) => toast.error("Couldn't switch workspaces", { description: error.message }),
                });
              }}
            >
              <WorkspaceAvatar name={item.name} logo={item.logo} color={item.color} size={16} />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              {item.id === workspace.id ? (
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.5} className="text-foreground" />
              ) : (
                <DropdownMenuShortcut>{roleLabel(item.role)}</DropdownMenuShortcut>
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void navigate({ to: "/workspaces/new" })}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
          New workspace
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void navigate({ to: "/settings/workspace" })}>
          <HugeiconsIcon icon={Settings01Icon} strokeWidth={1.5} />
          Workspace settings
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const THEMES = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
] as const;

function UserMenu() {
  const { me } = useActiveWorkspace();
  const navigate = useNavigate();
  const signOut = useSignOut();
  const { theme = "system", setTheme } = useTheme();
  const platform = useKbdPlatform();
  const themeLabel = THEMES.find((item) => item.value === theme)?.label ?? "System";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Account"
        className="flex h-7 items-center gap-1 rounded-md pr-1 pl-0.5 outline-none hover:bg-accent focus-visible:bg-accent aria-expanded:bg-accent"
      >
        <Avatar size="sm">
          {me.user.image ? <AvatarImage src={me.user.image} alt="" /> : null}
          <AvatarFallback>{initials(me.user.name || me.user.email)}</AvatarFallback>
        </Avatar>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[248px]">
        <div className="flex items-center gap-2.5 px-1.5 pt-1.5 pb-2">
          <Avatar>
            {me.user.image ? <AvatarImage src={me.user.image} alt="" /> : null}
            <AvatarFallback>{initials(me.user.name || me.user.email)}</AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-medium">{me.user.name}</span>
            <span className="truncate text-xs text-muted-foreground">{me.user.email}</span>
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void navigate({ to: "/settings/members" })}>
          <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.5} />
          Invite people
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <HugeiconsIcon icon={Sun03Icon} strokeWidth={1.5} />
            Theme
            <span className="ml-auto text-xs text-muted-foreground">{themeLabel}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={theme} onValueChange={(value) => setTheme(String(value))}>
              {THEMES.map((item) => (
                <DropdownMenuRadioItem key={item.value} value={item.value}>
                  {item.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onClick={() => void navigate({ to: "/settings/account" })}>
          <HugeiconsIcon icon={Settings01Icon} strokeWidth={1.5} />
          Settings
          <DropdownMenuShortcut>{formatShortcut("mod+,", platform)}</DropdownMenuShortcut>
        </DropdownMenuItem>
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
