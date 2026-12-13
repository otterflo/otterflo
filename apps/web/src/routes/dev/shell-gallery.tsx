import { useEffect, useState, type ReactNode } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Button } from "@otterflo/ui/components/button";
import { FileTab, FileTabDot, FileTabs } from "@otterflo/ui/components/file-tabs";
import { AgentReply, ChatThread, OtterAgentIcon, UserMessage } from "@otterflo/ui/components/first-light";
import { FirstLightFileIcon } from "@otterflo/ui/components/first-light-file-icon";
import { Input } from "@otterflo/ui/components/input";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { SidebarContent } from "@otterflo/ui/components/sidebar";
import { Switch } from "@otterflo/ui/components/switch";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Tree, TreeRow } from "@otterflo/ui/components/tree";
import { ArrowDown01Icon, ArrowLeft01Icon, ArrowUp02Icon, BookOpen01Icon, HugeiconsIcon, Message01Icon, SquareLock02Icon } from "@otterflo/ui/lib/icons";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { Page as DocPage } from "@/features/files/editor/page/dev-gallery";
import { BreadcrumbView, FileBarControls, SaveStatus } from "@/features/files/editor/file-bar";
import { AskButton } from "@/features/files/editor/ask-about-file";
import { FileMenuView, fileMenuGroups } from "@/features/files/editor/file-menu";
import type { BodyMode } from "@/features/files/editor/file-body";
import { ViewSwitch, viewSwitchSpec } from "@/features/files/editor/view-switch";
import { FileIcon, FolderIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { Board as HomeBoard, HomeGalleryProviders } from "@/features/files/home/dev-gallery";
import { RunningItemView } from "@/features/runs/running-popover";
import { SETTINGS_NAV, SETTINGS_NAV_ROW } from "@/features/settings/settings-layout";
import { SettingsCard, SettingsPage, SettingsRow, SettingsSection } from "@/features/settings/settings-page";
import { NewRow, PinnedRow, PinnedRows, SectionsMenuItems } from "@/features/side-panel/activity-side-panel";
import { SectionFrame } from "@/features/side-panel/section-frame";
import { DEFAULT_SECTION_ORDER, foldSection, moveBy } from "@/features/side-panel/sections";
import type { TreeNode } from "@/lib/tree/tree-state";
import { ActivityBar } from "@/shell/activity-bar";
import { CommandPaletteContext } from "@/shell/command-palette-state";
import type { PanelControl } from "@/shell/layout-store";
import { activities } from "@/shell/registry";
import { LeadingPanelToggle, SidePanelControlContext, SidePanelHeader } from "@/shell/side-panel-header";
import { DevTrafficLights, PaneEdgesProvider, PaneSide, useLeadingInset, windowDragRegion } from "@/shell/window-chrome";

/** /dev/shell?view=split&chrome=desktop&theme=light. Use fixture counts instead of live Inbox badges. */
const sampleActivities = activities.map((activity) => ({ ...activity, useBadge: activity.id === "inbox" ? () => 3 : undefined }));
// This route has no workspace slug. Link only to examples that exist in First Light.
const examples: Record<string, string> = { chats: "chat", design: "design", tasks: "tasks", plugins: "plugins" };
const team = { color: "magenta", icon: "megaphone" } as const;
const brief = "Holiday drop brief.md";
const chatIcon = <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} aria-hidden className="size-4" />;

type Row = { name: string; icon: ReactNode; depth?: number; expanded?: boolean; meta?: string };
const sections: Record<string, { title: string; rows: Row[] }> = {
  chats: {
    title: "Chats",
    rows: [
      { name: "Holiday launch", icon: chatIcon, meta: "Now" },
      { name: "Launch email draft", icon: chatIcon, meta: "12m" },
      { name: "Weekly sales report", icon: chatIcon, meta: "1h" },
      { name: "All chats", icon: <span aria-hidden /> },
    ],
  },
  favorites: {
    title: "Favorites",
    rows: [
      { name: "Launch checklist", icon: <FirstLightFileIcon kind="task" />, meta: "Marketing" },
      { name: "Pipeline.csv", icon: <FileIcon name="Pipeline.csv" />, meta: "Sales" },
      { name: "Website refresh", icon: <FirstLightFileIcon kind="design" />, meta: "Design" },
    ],
  },
  teamspaces: {
    title: "Team Folders",
    rows: [
      { name: "Sales", icon: <TeamFolderSquare team={{ color: "saffron", icon: "chart" }} />, expanded: false },
      { name: "Marketing", icon: <TeamFolderSquare team={team} />, expanded: true },
      { name: "Holiday drop", icon: <FirstLightFileIcon kind="project" />, depth: 1, expanded: true },
      { name: brief, icon: <FileIcon name={brief} />, depth: 2 },
      { name: "Rate card.csv", icon: <FileIcon name="Rate card.csv" />, depth: 2 },
      { name: "Development", icon: <TeamFolderSquare team={{ color: "indigo", icon: "code" }} />, expanded: false },
      { name: "Design", icon: <TeamFolderSquare team={{ color: "orange", icon: "design" }} />, expanded: false },
      { name: "Support", icon: <TeamFolderSquare team={{ color: "violet", icon: "support" }} />, expanded: false },
      { name: "Legal", icon: <TeamFolderSquare team={{ color: "red", icon: "legal" }} />, expanded: false },
    ],
  },
  shared: {
    title: "Shared with you",
    rows: [{ name: "Q1 pitch notes", icon: <FileIcon name="Q1 pitch notes.md" /> }],
  },
  private: {
    title: "Private",
    rows: [
      { name: "Ideas", icon: <FolderIcon />, expanded: false },
      { name: "Notes to self", icon: <FileIcon name="Notes to self.md" /> },
    ],
  },
};

function SidePanel({ control, view }: { control: PanelControl; view: string }) {
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [order, setOrder] = useState(DEFAULT_SECTION_ORDER);
  const [search, setSearch] = useState<string | null>(null);
  return (
    <aside aria-label="Home" className="flex w-[280px] shrink-0 flex-col bg-sidebar text-sidebar-foreground">
      <CommandPaletteContext value={{ open: () => setSearch(""), close: () => setSearch(null) }}>
        <SidePanelControlContext value={control}>
          <SidePanelHeader menu={<SectionsMenuItems onSections={(open) => setCollapsed(open ? [] : [...order])} />}>Home</SidePanelHeader>
        </SidePanelControlContext>
      </CommandPaletteContext>
      <SidebarContent className="pb-3">
        {search !== null ? (
          <Input
            autoFocus aria-label="Filter sidebar" placeholder="Search the sidebar" className="mx-2 w-auto"
            value={search} onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") setSearch(null); }}
            onBlur={() => setSearch(null)}
          />
        ) : (
          <PinnedRows>
            <NewRow label="New" selected={view === "home"} />
            <PinnedRow label="Guide" icon={BookOpen01Icon} selected={false} />
          </PinnedRows>
        )}
        {order.map((id, index) => {
          const section = sections[id];
          if (!section) return null;
          const rows = section.rows.filter((row) => !search || row.name.toLowerCase().includes(search.toLowerCase()));
          if (!rows.length) return null;
          return (
            <SectionFrame
              key={id}
              id={id}
              label={section.title}
              labelIcon={id === "private" ? <HugeiconsIcon icon={SquareLock02Icon} aria-hidden className="size-3" /> : null}
              first={index === 0}
              last={index === order.length - 1}
              collapsed={collapsed.includes(id)}
              dot={false}
              dropLine={false}
              newItem={null}
              onToggle={() => setCollapsed(foldSection(collapsed, id, !collapsed.includes(id)))}
              onMove={(delta) => setOrder(moveBy(order, order, id, delta))}
              onDragStart={(event) => event.preventDefault()}
              onDragEnd={() => undefined}
            >
              <Tree aria-label={section.title} className="px-2">
                {rows.map((row) => (
                  <TreeRow
                    key={row.name}
                    depth={row.depth}
                    expanded={row.expanded}
                    icon={row.icon}
                    strong={id === "teamspaces" && !row.depth}
                    selected={(view === "split" && row.name === "Holiday launch") || (view === "doc" && row.name === brief)}
                    trailing={row.meta && <span className="text-xs text-muted-foreground">{row.meta}</span>}
                  >
                    <span className="truncate">{row.name}</span>
                  </TreeRow>
                ))}
              </Tree>
            </SectionFrame>
          );
        })}
      </SidebarContent>
    </aside>
  );
}

const folderNode = (id: string, name: string, parentId: string | null): TreeNode => ({
  id,
  parentId,
  rootId: "marketing",
  kind: "folder",
  name,
  path: "",
  updatedAt: "2026-12-08T09:00:00Z",
  updatedBy: { userId: "u-alex", name: "Alex Morgan", agent: null, runId: null },
});

const CHAIN: TreeNode[] = [folderNode("marketing", "Marketing", null), folderNode("holiday", "Holiday drop", "marketing")];
const PAGE_VIEWS = viewSwitchSpec("page");
const noop = () => {};
const FILE_MENU = fileMenuGroups({ write: true, file: true, move: true }, { "change-icon": noop, "copy-link": noop, download: noop, history: noop, rename: noop, move: noop, delete: noop });

function Doc() {
  const inset = useLeadingInset();
  const [mode, setMode] = useState<BodyMode>("rich");
  return (
    <section aria-label="Document" className="flex min-w-0 flex-[5] flex-col">
      <FileTabs leadingInset={inset} leading={<LeadingPanelToggle />} {...windowDragRegion()}>
        <FileTab active icon={<FileIcon name={brief} />} label="Holiday drop brief" signal={<FileTabDot variant="agent" label="Changed by an agent" />} />
        <FileTab icon={<FileIcon name="Rate card.csv" />} label="Rate card.csv" />
      </FileTabs>
      {/* The bar above the file (First Light, "File header (unified)"): narrow beside the chat. */}
      <BreadcrumbView
        chain={CHAIN} team={team} name={brief} className="pr-2 pl-4"
        fileIcon={<FileIcon name={brief} className="size-3.5 shrink-0" />}
        trailing={
          <FileBarControls
            saved={<SaveStatus status="saved" />}
            viewSwitch={<ViewSwitch spec={PAGE_VIEWS} value={mode} onChange={setMode} bindShortcut={false} />}
            ask={<AskButton />}
            more={<FileMenuView groups={FILE_MENU} />}
          />
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <DocPage framed={false} />
      </div>
    </section>
  );
}

function Chat() {
  const inset = useLeadingInset();
  const [decision, setDecision] = useState("");
  const [draft, setDraft] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  return (
    <section aria-label="Chat" className="flex min-w-0 flex-[6] flex-col border-r border-border">
      <FileTabs leadingInset={inset} leading={<LeadingPanelToggle />} {...windowDragRegion()}>
        <FileTab active icon={chatIcon} label="Holiday launch" />
      </FileTabs>
      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        <ChatThread>
          <UserMessage>What’s left for the holiday launch? Update the brief with a warmer opening.</UserMessage>
          <AgentReply
            summary="Worked for 18 seconds"
            steps={<p>Reviewed the launch timeline and updated the introduction in {brief}.</p>}
            review={
              <div className="flex flex-wrap items-center gap-2 rounded-xl border p-3">
                <FileIcon name={brief} className="size-5" />
                <span className="mr-auto font-medium">{brief}</span>
                {decision ? <span role="status" className="text-muted-foreground">{decision}</span> : (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setDecision("Rewound")}>Rewind</Button>
                    <Button size="sm" onClick={() => setDecision("Kept")}>Keep</Button>
                  </>
                )}
              </div>
            }
          >
            <p><strong className="font-semibold">The captions are due Tuesday.</strong> Sam needs them before the carousel goes out on Thursday.</p>
            <p>I opened the brief with a line about long dinners and kept the launch date and timeline in place.</p>
          </AgentReply>
          {notes.map((note, i) => <UserMessage key={i}>{note}</UserMessage>)}
        </ChatThread>
      </div>
      <div className="mx-auto w-full max-w-[768px] px-6 pb-5">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          Working in <FirstLightFileIcon kind="project" /> Holiday drop
          <OtterAgentIcon className="ml-2" /> Automatic
        </div>
        <form
          className="flex flex-col gap-2 rounded-2xl border bg-background p-3 shadow-sm focus-within:border-border-focus"
          onSubmit={(event) => {
            event.preventDefault();
            if (!draft.trim()) return;
            setNotes([...notes, draft.trim()]);
            setDraft("");
          }}
        >
          <Textarea
            aria-label="Reply" placeholder="Reply or type @ to add a file" className="max-h-32 min-h-12 border-0 p-1 text-md"
            value={draft} onChange={(event) => setDraft(event.target.value)}
          />
          <div className="flex items-center gap-2 pl-1">
            <AgentTile size="sm" label="Otterflo" />
            <span className="font-medium">Auto</span>
            <span className="mr-auto text-xs text-muted-foreground">Medium</span>
            <span className="rounded-md bg-tint px-2 py-1 text-xs font-medium text-tint-foreground">Ask</span>
            <Button type="submit" size="icon-lg" aria-label="Send reply" disabled={!draft.trim()}><HugeiconsIcon icon={ArrowUp02Icon} /></Button>
          </div>
        </form>
      </div>
    </section>
  );
}

function Settings() {
  return (
    <div className="flex min-h-0 flex-1">
      <nav className="flex w-60 shrink-0 flex-col gap-px border-r border-border bg-sidebar px-2 pt-2.5 pb-4 text-sidebar-foreground">
        <span className="flex h-[30px] shrink-0 items-center gap-2 rounded-sm pr-2 pl-1.5 text-xs font-medium text-muted-foreground">
          <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
          <span className="truncate">Back to Acme</span>
        </span>
        <div aria-hidden className="h-2.5 shrink-0" />
        {SETTINGS_NAV.slice(0, 3).map((group) => (
          <div key={group.label ?? "top"} className="flex flex-col gap-px">
            {group.label ? <div className="pt-3.5 pb-1 pl-2 text-xs font-medium text-muted-foreground">{group.label}</div> : null}
            {group.items.map((item) => (
              <span key={item.page} data-status={item.page === "account" ? "active" : undefined} className={SETTINGS_NAV_ROW}>
                <HugeiconsIcon icon={item.icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground group-data-[status=active]/nav:text-tint-foreground" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </span>
            ))}
          </div>
        ))}
      </nav>
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <SettingsPage title="Account" description="Your name, how Otterflo looks on this device, and how it reaches you.">
          <SettingsSection title="Profile">
            <SettingsCard>
              <SettingsRow label="Name" htmlFor="shell-name">
                <Input id="shell-name" defaultValue="Alex Morgan" />
              </SettingsRow>
              <SettingsRow label="Email" description="Where sign-in codes and notices go">
                <Input defaultValue="alex@acme.example" disabled />
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>
          <SettingsSection title="Notifications">
            <SettingsCard>
              <SettingsRow label="When an agent needs you" description="Approvals and questions from runs you started" controlWidth="auto">
                <Switch defaultChecked />
              </SettingsRow>
              <SettingsRow label="Daily summary" description="One email at 9 AM with what changed" controlWidth="auto">
                <Switch />
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>
        </SettingsPage>
      </main>
    </div>
  );
}

export function ShellGallery() {
  const params = new URLSearchParams(globalThis.location?.search);
  const view = params.get("view") ?? "home";
  const theme = params.get("theme") === "dark" ? "dark" : "light";
  // `?panel=closed` starts with the side panel hidden, for screenshots of its reopen button.
  const [open, setOpen] = useState(params.get("panel") !== "closed");
  useEffect(() => {
    if (view === "settings") return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || !matchesShortcut(event, "mod+b")) return;
      event.preventDefault();
      setOpen((value) => !value);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view]);
  const panel: PanelControl = { id: "side", label: "Side panel", place: "side", open, toggle: () => setOpen((value) => !value), shortcut: "mod+b" };
  return (
    <div data-shot="shell" className={cn(theme, "flex h-svh min-h-[600px] min-w-[960px] overflow-hidden bg-background text-sm text-foreground")}>
      <DevTrafficLights />
      {view === "settings" ? <Settings /> : (
        <>
          <div className={cn("flex shrink-0 flex-col bg-sidebar", open && "border-r border-border")}>
            <div className="flex min-h-0 flex-1">
              <ActivityBar
                activities={sampleActivities}
                targetFor={({ id }) => id === "files"
                  ? { to: "/dev/shell", search: true }
                  : { to: "/dev/first-light", hash: examples[id], disabled: !examples[id] }}
                activeId="files"
                onToggleSidePanel={panel.toggle}
                footer={<RunningItemView summary={{ running: 0, waiting: 0, toReview: 1 }} />}
              />
              {open ? <SidePanel control={panel} view={view} /> : null}
            </div>
            <div className={cn("flex h-[41px] shrink-0 items-center gap-2 border-t border-border font-medium", open ? "px-3.5" : "justify-center")}>
              <OtterMark size={24} />
              {open && <>Otterflo <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden className="size-3.5" /></>}
            </div>
          </div>
          <SidePanelControlContext value={panel}>
          <PaneEdgesProvider left={!open} right>
            {view === "split" ? (
              <>
                <PaneSide side="left"><Chat /></PaneSide>
                <PaneSide side="right"><Doc /></PaneSide>
              </>
            ) : view === "doc" ? (
              <Doc />
            ) : (
              <HomeGalleryProviders>
                <div className="flex min-w-0 flex-1 [&>div]:w-full! [&>div]:rounded-none! [&>div]:border-0!">
                  <HomeBoard height="100%" />
                </div>
              </HomeGalleryProviders>
            )}
          </PaneEdgesProvider>
          </SidePanelControlContext>
        </>
      )}
    </div>
  );
}
