import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FileTab, FileTabDot, FileTabs } from "@otterflo/ui/components/file-tabs";
import { Input } from "@otterflo/ui/components/input";
import { Switch } from "@otterflo/ui/components/switch";
import { Tree, TreeAgentDot, TreeRow } from "@otterflo/ui/components/tree";
import { Add01Icon, ArrowLeft01Icon, HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { RunningItemView } from "@/features/runs/running-popover";
import { Page as DocPage } from "@/features/files/editor/page/dev-gallery";
import { BreadcrumbView } from "@/features/files/editor/file-bar";
import { FileIcon, FolderIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { Board as HomeBoard, HomeGalleryProviders } from "@/features/files/home/dev-gallery";
import { SETTINGS_NAV, SETTINGS_NAV_ROW } from "@/features/settings/settings-layout";
import { SettingsCard, SettingsPage, SettingsRow, SettingsSection } from "@/features/settings/settings-page";
import { ActivityBar } from "@/shell/activity-bar";
import { HelpMenu } from "@/shell/help-menu";
import { activities } from "@/shell/registry";
import type { TreeNode } from "@/lib/tree/tree-state";

/*
 * Development only (`/dev/shell?view=home|doc|split|settings&theme=light|dark`): the shell at
 * 1280×800 with the app's shared pieces (the activity bar, tree rows, file tabs, Home, a page,
 * Settings' rows), on fixtures, so the type scale can be checked at the window size people use
 * without a signed-in workspace. The real side panels and pages read a workspace; these use the
 * same components and classes.
 */

type View = "home" | "doc" | "split" | "settings";

function param(name: string): string | null {
  return new URLSearchParams(globalThis.location?.search ?? "").get(name);
}

const TREE: { depth: number; name: string; icon: ReactNode; expanded?: boolean; selected?: boolean; agent?: boolean; strong?: boolean }[] = [
  { depth: 0, name: "General", icon: <TeamFolderSquare team={{ color: "saffron", icon: "home" }} size={16} />, expanded: true, strong: true },
  { depth: 1, name: "Company", icon: <FolderIcon />, expanded: false },
  { depth: 1, name: "Welcome.md", icon: <FileIcon name="Welcome.md" /> },
  { depth: 0, name: "Hearth & Co.", icon: <TeamFolderSquare team={{ color: "magenta", icon: "design" }} size={16} />, expanded: true, strong: true },
  { depth: 1, name: "Holiday drop", icon: <FolderIcon />, expanded: true },
  { depth: 2, name: "Holiday drop brief.md", icon: <FileIcon name="Holiday drop brief.md" />, selected: true },
  { depth: 2, name: "Carousel captions.md", icon: <FileIcon name="Carousel captions.md" />, agent: true },
  { depth: 2, name: "Rate card.csv", icon: <FileIcon name="Rate card.csv" /> },
  { depth: 2, name: "hero.png", icon: <FileIcon name="hero.png" /> },
  { depth: 0, name: "Fernway", icon: <TeamFolderSquare team={{ color: "orange", icon: "megaphone" }} size={16} />, expanded: false, strong: true },
  { depth: 0, name: "Studio", icon: <TeamFolderSquare team={{ color: "violet", icon: "people" }} size={16} />, expanded: false, strong: true },
];

function SidePanel() {
  return (
    <aside className="flex w-[280px] shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground">
      <div className="flex h-8 shrink-0 items-center justify-between pr-1.5 pl-3 text-sm font-semibold">
        Home
        <Button variant="ghost" size="icon-sm" aria-label="New">
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} className="size-4" />
        </Button>
      </div>
      <div className="px-1.5 pt-1">
        <Tree className="w-full">
          {TREE.map((row) => (
            <TreeRow
              key={`${row.depth}-${row.name}`}
              depth={row.depth}
              expanded={row.expanded}
              selected={row.selected}
              strong={row.strong}
              icon={row.icon}
              trailing={row.agent ? <TreeAgentDot /> : undefined}
            >
              <span className="truncate">{row.name}</span>
            </TreeRow>
          ))}
        </Tree>
      </div>
    </aside>
  );
}

const folderNode = (id: string, name: string, parentId: string | null): TreeNode => ({
  id,
  parentId,
  rootId: "r-fern",
  kind: "folder",
  name,
  path: "",
  updatedAt: "2026-12-08T09:00:00Z",
  updatedBy: { userId: "u-alex", name: "Alex Morgan", agent: null, runId: null },
});

/** Fernway › Projects › Spring launch › docs › Launch plan.md: long enough to fold in a narrow pane. */
const CHAIN: TreeNode[] = [
  folderNode("r-fern", "Fernway", null),
  folderNode("f-projects", "Projects", "r-fern"),
  folderNode("f-spring", "Spring launch", "f-projects"),
  folderNode("f-docs", "docs", "f-spring"),
];

function Breadcrumbs() {
  return (
    <BreadcrumbView
      chain={CHAIN}
      team={{ color: "orange", icon: "megaphone" }}
      name="Launch plan.md"
      className="pr-3 pl-4"
      trailing={
        <>
          <span className="text-xs text-muted-foreground">Saved</span>
          <Button size="sm" variant="outline">
            Share
          </Button>
        </>
      }
    />
  );
}

function Tabs() {
  return (
    <FileTabs>
      <FileTab active icon={<FileIcon name="Holiday drop brief.md" />} label="Holiday drop brief" onClose={() => undefined} />
      <FileTab icon={<FileIcon name="Carousel captions.md" />} label="Carousel captions" signal={<FileTabDot variant="agent" label="Changed by an agent" />} onClose={() => undefined} />
      <FileTab icon={<FileIcon name="Rate card.csv" />} label="Rate card" onClose={() => undefined} />
    </FileTabs>
  );
}

function Doc() {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <Tabs />
      <Breadcrumbs />
      <div className="min-h-0 flex-1 overflow-hidden">
        <DocPage framed={false} />
      </div>
    </div>
  );
}

/** A chat in the middle and the file panel at 500 on the right, where breadcrumbs run out of room first. */
function Split() {
  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col gap-4 border-r border-border p-6 text-sm">
        <div className="ml-auto max-w-[420px] rounded-lg bg-muted px-3.5 py-2.5">Tighten the second paragraph of the brief and make it cozier. Under 40 words.</div>
        <p className="max-w-[560px] leading-5">Done. I kept your opening line and leaned on the long-dinner idea. It's 32 words, waiting in the brief for you to keep or rewind.</p>
      </div>
      <div className="flex w-[500px] shrink-0 flex-col">
        <Tabs />
        <Breadcrumbs />
        <div className="min-h-0 flex-1 overflow-hidden">
          <DocPage framed={false} />
        </div>
      </div>
    </div>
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
  const view = (param("view") ?? "home") as View;
  const theme = param("theme") === "dark" ? "dark" : "light";
  return (
    <HomeGalleryProviders>
      <div data-shot="shell" className={cn(theme, "flex h-[800px] w-[1280px] flex-col overflow-hidden bg-background text-sm text-foreground")}>
        <header className="flex h-[38px] shrink-0 items-center justify-center border-b border-border bg-sidebar">
          <span className="flex h-7 w-[440px] items-center justify-center gap-2 rounded-md border border-border bg-background text-sm text-muted-foreground">
            <HugeiconsIcon icon={Search01Icon} strokeWidth={1.5} className="size-4" />
            Search files, chats and people
          </span>
        </header>
        <div className="flex min-h-0 flex-1">
          {view === "settings" ? null : (
            <ActivityBar
              activities={activities}
              activeId="files"
              onToggleSidePanel={() => undefined}
              footer={
                <>
                  <RunningItemView summary={{ running: 1, waiting: 0, toReview: 2 }} />
                  <HelpMenu />
                  <span className="flex size-8 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-foreground">A</span>
                </>
              }
            />
          )}
          {view === "settings" ? null : <SidePanel />}
          {view === "home" ? (
            <div className="flex min-w-0 flex-1 [&>div]:h-full! [&>div]:w-full! [&>div]:rounded-none! [&>div]:border-0!">
              <HomeBoard height={762} />
            </div>
          ) : view === "doc" ? (
            <Doc />
          ) : view === "split" ? (
            <Split />
          ) : (
            <Settings />
          )}
        </div>
      </div>
    </HomeGalleryProviders>
  );
}
