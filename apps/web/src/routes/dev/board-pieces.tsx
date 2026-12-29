import * as React from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  Command,
  CommandDialog,
  CommandFilters,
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
import { ResizeHandle } from "@otterflo/ui/components/resize-handle";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { OtterFace, OtterLogo } from "@otterflo/ui/components/otter-face";
import { StatusBar, StatusBarGroup, StatusDot, StatusItem } from "@otterflo/ui/components/status-bar";
import { Tag } from "@otterflo/ui/components/tag";
import { ToolTile } from "@otterflo/ui/components/tool-tile";
import { Tree, TreeAgentDot, TreeAgentWorking, TreeReadOnly, TreeRow, TreeSyncing } from "@otterflo/ui/components/tree";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import {
  AlertCircleIcon,
  ArrowReloadHorizontalIcon,
  CloudOffIcon,
  CloudSavingDone01Icon,
  HugeiconsIcon,
} from "@otterflo/ui/lib/icons";
import { FileIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { BoardBody, Caption, Group } from "./gallery-kit";

function FileTree() {
  return (
    <div className="w-[280px] rounded-xl border border-border bg-sidebar px-2 pb-2">
      <div className="flex h-9 items-center pl-1.5 text-sm font-semibold">Files</div>
      <Tree aria-label="Files">
        <TreeRow depth={0} expanded={false} strong icon={<TeamFolderSquare team={{ icon: "megaphone", color: "indigo" }} />}>
          marketing
        </TreeRow>
        <TreeRow depth={0} expanded strong icon={<TeamFolderSquare team={{ icon: "chart", color: "violet" }} />}>
          sales
        </TreeRow>
        <TreeRow depth={1} icon={<FileIcon name="win-back emails.md" />} trailing={<TreeAgentWorking />}>
          win-back emails.md
        </TreeRow>
        <TreeRow depth={1} icon={<ToolTile tool="google-drive" size={16} label="" />} trailing={<TreeSyncing />}>
          sales deck
        </TreeRow>
        <TreeRow depth={0} expanded strong icon={<TeamFolderSquare team={{ icon: "data", color: "red" }} />}>
          customer data
        </TreeRow>
        <TreeRow depth={1} expanded={false} icon={<ToolTile tool="postgres" size={16} label="" />} trailing={<TreeReadOnly />}>
          prod database
        </TreeRow>
        <TreeRow depth={1} selected icon={<FileIcon name="customer tracking.xlsx" />} trailing={<TreeAgentDot />}>
          customer tracking.xlsx
        </TreeRow>
        <TreeRow depth={1} icon={<FileIcon name="churn notes.md" />} className="bg-sidebar-accent">
          churn notes.md
        </TreeRow>
        <TreeRow depth={0} expanded strong icon={<TeamFolderSquare team={{ icon: "code", color: "magenta" }} />}>
          development
        </TreeRow>
        <TreeRow depth={1} expanded={false} icon={<ToolTile tool="github" size={16} label="" />}>
          acme/web
        </TreeRow>
        <TreeRow depth={0} expanded={false} strong icon={<TeamFolderSquare team={{ icon: "support", color: "orange" }} />}>
          customer success
        </TreeRow>
      </Tree>
    </div>
  );
}

function OpenFiles() {
  const [files, setFiles] = React.useState(["customer tracking.xlsx", "win-back emails.md", "accounts"]);
  const [active, setActive] = React.useState(files[0]);
  const close = (name: string) => setFiles((now) => now.filter((each) => each !== name));
  const icons: Record<string, React.ReactNode> = { accounts: <ToolTile tool="postgres" size={16} label="" /> };
  const signals: Record<string, React.ReactNode> = { "customer tracking.xlsx": <FileTabDot />, "win-back emails.md": <HalftoneSea state="working" size="row" /> };
  return (
    <div className="w-[300px] rounded-xl border border-line-raised bg-popover p-1.5 shadow-popover">
      <FileTabs
        onMove={(name, over) =>
          setFiles((now) => {
            const next = now.filter((each) => each !== name);
            next.splice(now.indexOf(over), 0, name);
            return next;
          })
        }
      >
        {files.map((name, index) => (
          <span key={name} data-tab-id={name} className="contents">
            <FileTab
              active={name === active}
              preview={index === files.length - 1}
              icon={icons[name] ?? <FileIcon name={name} />}
              label={name}
              note={name === "accounts" ? "Sales" : undefined}
              signal={signals[name]}
              onSelect={() => setActive(name)}
              onClose={() => close(name)}
            />
          </span>
        ))}
      </FileTabs>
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

const SALES = { name: "Sales", icon: "chart", color: "violet" } as const;
const MARKETING = { name: "Marketing", icon: "megaphone", color: "indigo" } as const;
const PALETTE_ROWS = [
  { value: "email", name: "churn email.md", team: SALES, tag: <Tag tone="amber" size="row" label="Waiting for you" />, time: "8:51 AM" },
  { value: "notes", name: "churn notes.md", team: MARKETING, tag: undefined, time: <WorkingDots className="inline-block align-middle" /> },
  { value: "model", name: "Churn model.xlsx", team: SALES, tag: undefined, time: "Dec 18" },
];

/** ⌘K, in its window. */
function Palette() {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("churn");
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Open the palette
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <Command resetKey={query}>
          <CommandInput autoFocus value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search" />
          <CommandFilters aria-label="Filters">
            <Button variant="ghost" aria-pressed className="px-[9px] font-normal aria-pressed:bg-selected-row">
              Everything
            </Button>
            <Button variant="ghost" className="px-[9px] font-normal text-muted-foreground">
              Files
            </Button>
          </CommandFilters>
          <CommandList>
            <CommandGroup>
              <CommandItem value="ask" tall passive icon={<OtterFace size={18} />} shortcut="shift+enter" meta="Answer with sources" onSelect={() => setOpen(false)}>
                Ask Otterflo about <span className="font-semibold">{query}</span>
              </CommandItem>
            </CommandGroup>
            <CommandGroup heading="Files">
              {PALETTE_ROWS.map(({ value, name, team, tag, time }) => (
                <CommandItem key={value} value={value} icon={<FileIcon name={name} />} tags={tag} place={{ icon: <TeamFolderSquare team={team} size={14} />, name: team.name }} time={time} onSelect={() => setOpen(false)}>
                  <CommandHighlight text={name} ranges={[[0, 5]]} />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
          <CommandFooter>
            <CommandHint keys="↑↓">Move</CommandHint>
            <CommandHint keys="↵">Open</CommandHint>
            <CommandHint keys="⌥↵">Open to the side</CommandHint>
          </CommandFooter>
        </Command>
      </CommandDialog>
    </>
  );
}

/** The same parts under a button, to pick one of a few: small. */
function PickList() {
  const [query, setQuery] = React.useState("");
  return (
    <div className="flex w-72 flex-col overflow-hidden rounded-lg bg-popover text-sm text-popover-foreground shadow-popover">
      <Command resetKey={query}>
        <CommandInput value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Find a file" placeholder="Find a file" />
        <CommandList>
          <CommandGroup heading="Files">
            {PALETTE_ROWS.map(({ value, name, team }) => (
              <CommandItem key={value} value={value} icon={<FileIcon name={name} />} meta={team.name} onSelect={() => {}}>
                {name}
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandSeparator />
          <CommandItem value="none" onSelect={() => {}}>
            No file
          </CommandItem>
        </CommandList>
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
  return (
    <BoardBody>
      <Group title="File tree rows" note="26 high, radius 6, 16 per level. Fixed slots: chevron, icon, name, one trailing signal.">
        <FileTree />
      </Group>
      <Group title="Open files" note="The list under a file's name in the header. Drag a row, or ⌥ with an arrow. A dot means it isn't saved.">
        <OpenFiles />
      </Group>
      <Group title="Runner and sync chips" note="Bare in the status bar, outlined in headers. The main color only when an agent is running.">
        <Chips />
      </Group>
      <Group title="Command palette" note="⌘K, 640 wide: a thing's row says how it stands, its team folder and when it changed. The first row asks Otterflo.">
        <Palette />
      </Group>
      <Group title="A list to pick from" note="The palette's parts in a popover: rows of 32, without a foot.">
        <PickList />
      </Group>
      <Group title="Tool tiles, logo, resize handle" note="Real logos on a tile in the brand's color. The handle shows its grip on hover or focus.">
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
            <OtterLogo size={20} />
            <OtterLogo size={30} />
            <OtterLogo size={44} />
          </div>
          <Resize />
        </div>
      </Group>
    </BoardBody>
  );
}
