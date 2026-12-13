import * as React from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  Command,
  CommandFooter,
  CommandGroup,
  CommandHighlight,
  CommandHint,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@otterflo/ui/components/command";
import { FileTab, FileTabDot, FileTabs } from "@otterflo/ui/components/file-tabs";
import { KeepBar } from "@otterflo/ui/components/keep-bar";
import { OtterAgentIcon } from "@otterflo/ui/components/agent-tile";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { ResizeHandle } from "@otterflo/ui/components/resize-handle";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { StatusBar, StatusBarGroup, StatusDot, StatusItem } from "@otterflo/ui/components/status-bar";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { ToolTile } from "@otterflo/ui/components/tool-tile";
import { Tree, TreeAgentDot, TreeAgentWorking, TreeReadOnly, TreeRow, TreeSyncing } from "@otterflo/ui/components/tree";
import { VersionGroupLabel, VersionRow } from "@otterflo/ui/components/version-history";
import {
  AlertCircleIcon,
  ArrowDataTransferHorizontalIcon,
  ArrowReloadHorizontalIcon,
  Cancel01Icon,
  ChartIncreaseIcon,
  CloudOffIcon,
  CloudSavingDone01Icon,
  CustomerService01Icon,
  File02Icon,
  GridTableIcon,
  HistoryIcon,
  HugeiconsIcon,
  LayoutTwoRowIcon,
  Megaphone01Icon,
  SourceCodeIcon,
} from "@otterflo/ui/lib/icons";
import { BoardBody, Caption, Group } from "./gallery-kit";

const file = (icon = File02Icon) => <HugeiconsIcon icon={icon} strokeWidth={1.5} />;

function FileTree() {
  return (
    <div className="w-[280px] rounded-xl border border-border bg-sidebar px-2 pb-2">
      <div className="flex h-9 items-center pl-1.5 text-sm font-semibold">Files</div>
      <Tree aria-label="Files">
        <TreeRow depth={0} expanded={false} strong icon={<TeamSquare color="indigo" icon={Megaphone01Icon} />}>
          marketing
        </TreeRow>
        <TreeRow depth={0} expanded strong icon={<TeamSquare color="violet" icon={ChartIncreaseIcon} />}>
          sales
        </TreeRow>
        <TreeRow depth={1} icon={file()} trailing={<TreeAgentWorking />}>
          win-back emails.md
        </TreeRow>
        <TreeRow depth={1} icon={<ToolTile tool="google-drive" size={16} label="" />} trailing={<TreeSyncing />}>
          sales deck
        </TreeRow>
        <TreeRow depth={0} expanded strong icon={<TeamSquare color="red" icon={LayoutTwoRowIcon} />}>
          customer data
        </TreeRow>
        <TreeRow depth={1} expanded={false} icon={<ToolTile tool="postgres" size={16} label="" />} trailing={<TreeReadOnly />}>
          prod database
        </TreeRow>
        <TreeRow depth={1} selected icon={file(GridTableIcon)} trailing={<TreeAgentDot />}>
          customer tracking.xlsx
        </TreeRow>
        <TreeRow depth={1} icon={file()} className="bg-sidebar-accent">
          churn notes.md
        </TreeRow>
        <TreeRow depth={0} expanded strong icon={<TeamSquare color="magenta" icon={SourceCodeIcon} />}>
          development
        </TreeRow>
        <TreeRow depth={1} expanded={false} icon={<ToolTile tool="github" size={16} label="" />}>
          acme/web
        </TreeRow>
        <TreeRow depth={0} expanded={false} strong icon={<TeamSquare color="orange" icon={CustomerService01Icon} />}>
          customer success
        </TreeRow>
      </Tree>
    </div>
  );
}

function Tabs() {
  return (
    <div className="w-[640px] overflow-hidden rounded-xl border border-border bg-background">
      <FileTabs
        actions={
          <>
            <Button variant="ghost" size="icon-sm" aria-label="History" aria-pressed>
              <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Swap sides">
              <HugeiconsIcon icon={ArrowDataTransferHorizontalIcon} strokeWidth={1.5} />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Close">
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} />
            </Button>
          </>
        }
      >
        <FileTab active icon={file(GridTableIcon)} label="customer tracking.xlsx" signal={<FileTabDot />} onClose={() => {}} />
        <FileTab icon={file()} label="win-back emails.md" signal={<HalftoneSea state="working" size="row" />} onClose={() => {}} />
        <FileTab icon={<ToolTile tool="postgres" size={16} label="" />} label="accounts" onClose={() => {}} />
      </FileTabs>
      <div className="flex h-14 items-center gap-2 px-4 text-sm text-muted-foreground">
        customer data <span aria-hidden>›</span> <span className="font-medium text-foreground">customer tracking.xlsx</span>
      </div>
    </div>
  );
}

function History() {
  return (
    <div className="w-[340px] rounded-xl border border-border bg-sidebar px-2 pb-2">
      <div className="flex h-9 items-center gap-2 px-1.5">
        <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} className="size-4 text-muted-foreground" />
        <span className="text-sm font-semibold">History</span>
        <span className="text-sm text-muted-foreground">customer tracking.xlsx</span>
      </div>
      <VersionGroupLabel first>Today</VersionGroupLabel>
      <VersionRow author="Claude Code for Alex" agent detail="12 cells" time="Now" selected />
      <VersionRow author="Alex" detail="renewal dates" time="2 h ago" onRewind={() => {}} className="bg-accent" />
      <VersionGroupLabel>This week</VersionGroupLabel>
      <VersionRow author="Codex for Dana" agent detail="3 rows" time="Fri" onRewind={() => {}} />
      <VersionRow author="Sam" detail="created the sheet" time="Mon" onRewind={() => {}} />
    </div>
  );
}

function Chips() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <Caption className="w-16">Runner</Caption>
        <StatusItem variant="chip" tone="strong">
          <StatusDot tone="success" />
          runner-prod-1
        </StatusItem>
        <StatusItem variant="chip" tone="strong">
          <StatusDot tone="agent" />
          runner-prod-1 · 2 agents
        </StatusItem>
        <StatusItem variant="chip">
          <StatusDot tone="offline" />
          sam-laptop offline
        </StatusItem>
        <StatusItem variant="chip" tone="strong">
          <StatusDot tone="warning" />
          Update runner
        </StatusItem>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <Caption className="w-16">Sync</Caption>
        <StatusItem variant="chip" tone="strong">
          <HugeiconsIcon icon={CloudSavingDone01Icon} strokeWidth={1.75} />
          All files synced
        </StatusItem>
        <StatusItem variant="chip" tone="strong">
          <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.75} />
          Syncing 12 files
        </StatusItem>
        <StatusItem variant="chip" tone="destructive">
          <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.75} />
          2 files didn't sync
        </StatusItem>
        <StatusItem variant="chip">
          <HugeiconsIcon icon={CloudOffIcon} strokeWidth={1.75} />
          Offline, changes saved here
        </StatusItem>
      </div>
      <div className="w-[640px] overflow-hidden rounded-md border border-border">
        <StatusBar>
          <StatusBarGroup>
            <StatusItem>
              <HugeiconsIcon icon={CloudSavingDone01Icon} strokeWidth={1.75} />
              All files synced
            </StatusItem>
            <StatusItem>
              <StatusDot tone="success" />
              runner-prod-1
            </StatusItem>
          </StatusBarGroup>
          <StatusBarGroup>
            <StatusItem tone="working">
              <HalftoneSea state="working" size="row" />
              Claude Code for Alex
            </StatusItem>
            <StatusItem>3 here</StatusItem>
          </StatusBarGroup>
        </StatusBar>
      </div>
    </div>
  );
}

function Palette() {
  const [query, setQuery] = React.useState("churn");
  return (
    <div className="flex w-[560px] flex-col overflow-hidden rounded-xl bg-popover text-sm text-popover-foreground shadow-dialog">
      <Command resetKey={query}>
        <CommandInput value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search" />
        <CommandList>
          <CommandGroup heading="Files">
            <CommandItem value="notes" icon={file()} meta="customer data" onSelect={() => {}}>
              <CommandHighlight text="churn notes.md" ranges={[[0, 5]]} />
            </CommandItem>
            <CommandItem value="model" icon={file(GridTableIcon)} meta="sales" onSelect={() => {}}>
              <CommandHighlight text="Churn model.xlsx" ranges={[[0, 5]]} />
            </CommandItem>
          </CommandGroup>
          <CommandSeparator />
          <CommandItem value="ask" icon={<OtterAgentIcon />} shortcut="mod+enter" onSelect={() => {}}>
            Ask an agent about “{query}”
          </CommandItem>
        </CommandList>
        <CommandFooter>
          <CommandHint keys="↑↓">Move</CommandHint>
          <CommandHint keys="↵">Open</CommandHint>
          <CommandHint keys="⌥↵">Open to the side</CommandHint>
        </CommandFooter>
      </Command>
    </div>
  );
}

function Resize() {
  const [width, setWidth] = React.useState(220);
  return (
    <div className="flex h-28 w-[560px] overflow-hidden rounded-xl border border-border">
      <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">Chat</div>
      <ResizeHandle value={width} onResize={(delta) => setWidth((current) => Math.min(400, Math.max(120, current - delta)))} />
      <div className="flex shrink-0 items-center justify-center bg-sidebar text-xs text-muted-foreground" style={{ width }}>
        Editor · {width}px
      </div>
    </div>
  );
}

/** Board 05 · Otterflo pieces (Paper "Otterflo — Design", Components page). */
export function PiecesBoard() {
  const [last, setLast] = React.useState("Click into the bar, then press its keys.");
  return (
    <BoardBody>
      <Group title="File tree rows" note="26 high, radius 6, 16 per level. Fixed slots: chevron, icon, name, one trailing signal.">
        <FileTree />
      </Group>
      <Group title="File tabs" note="A 32 bar. The open tab is white with a 2px blue top. A blue dot means an agent changed the file.">
        <Tabs />
      </Group>
      <Group title="Keep / Rewind bar" note="Floats over the bottom of the editor · 32 high, 24 buttons inset 4 (10 − 4 = 6).">
        <ShortcutScope className="flex flex-col gap-2 rounded-xl border border-dashed border-border p-4">
          <KeepBar
            count={12}
            onPrevious={() => setLast("Previous change")}
            onNext={() => setLast("Next change")}
            onRewind={() => setLast("Rewind")}
            onKeep={() => setLast("Keep")}
          />
          <span className="text-xs text-muted-foreground" aria-live="polite">
            Last: {last}
          </span>
        </ShortcutScope>
      </Group>
      <Group title="Version history" note="Every change is kept. Agents are named with whose access they used. Rewind shows on hover.">
        <History />
      </Group>
      <Group title="Runner and sync chips" note="Bare in the status bar, outlined in headers. Blue only when an agent is running.">
        <Chips />
      </Group>
      <Group title="Command palette" note="⌘K searches file names first, then chats. The last row hands the query to an agent.">
        <Palette />
      </Group>
      <Group title="Tool tiles, app icon, resize handle" note="Real logos on a tile in the brand's color. The handle shows its grip on hover or focus.">
        <div className="flex flex-wrap items-center gap-6">
          <div className="flex items-center gap-1">
            <ToolTile tool="github" size={28} />
            <ToolTile tool="postgres" size={28} />
            <ToolTile tool="google-drive" size={28} />
          </div>
          <div className="flex items-center gap-1">
            <ToolTile tool="github" />
            <ToolTile tool="postgres" />
            <ToolTile tool="google-drive" />
          </div>
          <div className="flex items-center gap-2">
            <OtterMark size={20} />
            <OtterMark size={36} />
            <OtterMark size={40} />
            <OtterMark variant="tile" size={20} />
            <OtterMark variant="tile" size={40} />
          </div>
          <Resize />
        </div>
      </Group>
    </BoardBody>
  );
}
