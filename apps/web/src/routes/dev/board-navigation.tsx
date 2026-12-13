import * as React from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@otterflo/ui/components/dropdown-menu";
import { Separator } from "@otterflo/ui/components/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarTitle,
} from "@otterflo/ui/components/sidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  ChartIncreaseIcon,
  CheckListIcon,
  CommandIcon,
  Delete02Icon,
  Folder01Icon,
  HistoryIcon,
  Home01Icon,
  HugeiconsIcon,
  Link01Icon,
  Logout01Icon,
  Megaphone01Icon,
  PencilEdit02Icon,
  Settings01Icon,
  SourceCodeIcon,
  Sun03Icon,
  TaskDone01Icon,
  UserAdd01Icon,
} from "@otterflo/ui/lib/icons";
import { OtterAgentIcon } from "@otterflo/ui/components/agent-tile";
import { BoardBody, Caption, Group, PinnedExamplesContext } from "./gallery-kit";

function TabsSpecimens() {
  return (
    <div className="flex flex-wrap items-start gap-14">
      <div className="flex flex-col gap-7">
        <div className="flex flex-col gap-2.5">
          <Caption>Segmented</Caption>
          <Tabs defaultValue="chat">
            <TabsList>
              <TabsTrigger value="chat">Chat</TabsTrigger>
              <TabsTrigger value="files">Files</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <div className="flex w-[340px] flex-col gap-2.5">
          <Caption>Line</Caption>
          <Tabs defaultValue="members">
            <TabsList variant="line">
              <TabsTrigger value="members">Members</TabsTrigger>
              <TabsTrigger value="access">Access</TabsTrigger>
              <TabsTrigger value="activity">Activity</TabsTrigger>
            </TabsList>
            <TabsContent value="members" className="pt-2 text-xs text-muted-foreground">
              Line tabs sit on a panel edge.
            </TabsContent>
          </Tabs>
        </div>
      </div>
      <div className="flex flex-col gap-2.5">
        <Caption>Keyboard focus on a tab</Caption>
        <Tabs defaultValue="chat">
          <TabsList>
            <TabsTrigger value="chat">Chat</TabsTrigger>
            <TabsTrigger value="files" data-preview="focus" className="bg-accent text-foreground">
              Files
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
    </div>
  );
}

function UserMenu() {
  const pinned = React.useContext(PinnedExamplesContext);
  const [theme, setTheme] = React.useState("light");
  return (
    <div className={pinned ? "h-[230px] w-[248px]" : undefined}>
      <DropdownMenu open={pinned || undefined} modal={false}>
        <DropdownMenuTrigger render={<Button variant="ghost" size="sm" />}>
          Alex Morgan
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-[248px]">
          <div className="flex items-center gap-2.5 px-1.5 pt-1.5 pb-2">
            <Avatar>
              <AvatarFallback>AM</AvatarFallback>
            </Avatar>
            <div className="flex flex-col">
              <span className="text-sm font-medium">Alex Morgan</span>
              <span className="text-xs text-muted-foreground">alex@acme.example</span>
            </div>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem>
            <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.5} />
            Invite people
          </DropdownMenuItem>
          <DropdownMenuItem>
            <HugeiconsIcon icon={CommandIcon} strokeWidth={1.5} />
            Keyboard shortcuts
            <DropdownMenuShortcut>⌘/</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <HugeiconsIcon icon={Sun03Icon} strokeWidth={1.5} />
              Theme
              <span className="ml-auto text-xs text-muted-foreground">Light</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
                <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem>
            <HugeiconsIcon icon={Settings01Icon} strokeWidth={1.5} />
            Settings
            <DropdownMenuShortcut>⌘,</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem>
            <HugeiconsIcon icon={Logout01Icon} strokeWidth={1.5} />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function ContextMenu() {
  const pinned = React.useContext(PinnedExamplesContext);
  return (
    <div className={pinned ? "h-[300px] w-[248px]" : undefined}>
      <DropdownMenu open={pinned || undefined} modal={false}>
        <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>customer tracking.xlsx</DropdownMenuTrigger>
        <DropdownMenuContent className="w-[248px]">
          <DropdownMenuItem inset>
            Open
            <DropdownMenuShortcut>↵</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem inset>
            Open to the side
            <DropdownMenuShortcut>⌥↵</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem>
            <OtterAgentIcon />
            Ask an agent
            <DropdownMenuShortcut>⌘J</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem>
            <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.5} />
            Share
          </DropdownMenuItem>
          <DropdownMenuItem>
            <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
            Copy link
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Versions</DropdownMenuLabel>
            <DropdownMenuItem>
              <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.5} />
              Rename
              <DropdownMenuShortcut>F2</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem>
              <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} />
              Version history
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive">
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
            Delete
            <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

const TEAMS = [
  { name: "General", color: "saffron", icon: Home01Icon },
  { name: "Marketing", color: "indigo", icon: Megaphone01Icon, open: true },
  { name: "Sales", color: "violet", icon: ChartIncreaseIcon },
  { name: "Development", color: "magenta", icon: SourceCodeIcon },
] as const;

function TasksPanel() {
  return (
    <div className="h-[420px] w-[260px] overflow-hidden rounded-xl border border-border">
      <SidebarProvider className="h-full min-h-0">
        <Sidebar collapsible="none" className="w-[260px] border-r-0">
          <SidebarHeader>
            <SidebarTitle>
              Tasks
              <Button variant="ghost" size="icon-sm" aria-label="New task">
                <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} className="size-4" />
              </Button>
            </SidebarTitle>
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton className="font-medium">
                    <HugeiconsIcon icon={TaskDone01Icon} strokeWidth={1.5} />
                    <span>My tasks</span>
                  </SidebarMenuButton>
                  <SidebarMenuBadge>7</SidebarMenuBadge>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroup>
            <SidebarGroup>
              <SidebarGroupLabel>Teams</SidebarGroupLabel>
              <SidebarMenu>
                {TEAMS.map((team) => (
                  <SidebarMenuItem key={team.name}>
                    <SidebarMenuButton className="pl-1 font-medium">
                      <HugeiconsIcon
                        icon={"open" in team ? ArrowDown01Icon : ArrowRight01Icon}
                        strokeWidth={1.75}
                        className="size-3.5! w-4"
                      />
                      <TeamSquare color={team.color} icon={team.icon} size={16} />
                      <span>{team.name}</span>
                    </SidebarMenuButton>
                    {"open" in team ? (
                      <SidebarMenuSub>
                        <SidebarMenuSubItem>
                          <SidebarMenuSubButton href="#tasks" isActive>
                            <HugeiconsIcon icon={CheckListIcon} strokeWidth={1.5} />
                            <span>Tasks</span>
                          </SidebarMenuSubButton>
                          <SidebarMenuBadge>9</SidebarMenuBadge>
                        </SidebarMenuSubItem>
                        <SidebarMenuSubItem>
                          <SidebarMenuSubButton href="#projects" className="font-medium">
                            <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} />
                            <span>Projects</span>
                          </SidebarMenuSubButton>
                          <SidebarMenuBadge>3</SidebarMenuBadge>
                        </SidebarMenuSubItem>
                      </SidebarMenuSub>
                    ) : null}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
            <SidebarGroup>
              <SidebarGroupLabel>Your projects</SidebarGroupLabel>
              <SidebarMenu>
                {[
                  ["Spring launch", "8/14"],
                  ["Q1 renewals", "2/9"],
                ].map(([name, count]) => (
                  <SidebarMenuItem key={name}>
                    <SidebarMenuButton className={name === "Q1 renewals" ? "bg-sidebar-accent font-medium" : "font-medium"}>
                      <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} />
                      <span>{name}</span>
                    </SidebarMenuButton>
                    <SidebarMenuBadge>{count}</SidebarMenuBadge>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
      </SidebarProvider>
    </div>
  );
}

export function NavigationBoard() {
  return (
    <BoardBody>
      <Group title="Tabs" note="The selected tab is blue. Segmented tabs (28) switch views of one thing; line tabs (32) sit on a panel edge.">
        <TabsSpecimens />
      </Group>
      <Group title="Dropdown and context menu" note="Radius 10 with a 4px inset, so items are 6. Items are 26 at 13px. Icons muted, shortcuts right, destructive last.">
        <div className="flex flex-wrap items-start gap-12">
          <UserMenu />
          <ContextMenu />
        </div>
      </Group>
      <Group title="Sidebar" note="The side panel on the sidebar gray: a 32 header, 26 rows at 13px, 12px section labels. The open view is tinted.">
        <div className="flex flex-wrap items-start gap-8">
          <TasksPanel />
          <div className="flex max-w-[280px] flex-col gap-2 text-xs text-muted-foreground">
            <span>Rows: My tasks (medium), team rows with chevron and team square, a selected sub-row with its count in indigo.</span>
            <Separator />
            <span>"Q1 renewals" shows the hover fill.</span>
          </div>
        </div>
      </Group>
    </BoardBody>
  );
}
