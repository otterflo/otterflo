import type { ReactNode } from "react";
import { AgentAvatar } from "@otterflo/ui/components/agent-avatar";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { OtterAppIcon } from "@otterflo/ui/components/otter-app-icon";
import { OtterLogo } from "@otterflo/ui/components/otter-face";
import { OtterLockup } from "@otterflo/ui/components/otter-lockup";
import { Tree, TreeRow } from "@otterflo/ui/components/tree";
import { WorkspaceIcon, type WorkspaceIconKind } from "@otterflo/ui/components/workspace-icon";
import { COLOR_ICON_NAMES } from "@otterflo/ui/lib/color-icons";
import { ArrowDown01Icon, ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { KindMark } from "@/features/design/kinds/kind-icon";
import { FileIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { FILE_EXTENSIONS } from "@/features/files/file-icon-kind";
import { NodeIcon } from "@/features/files/node-icon";
import { RepoFolderIcon } from "@/features/github/github-bits";
import { menuIcon, ROLE_DRAWINGS, type MenuSection } from "@/features/icons/drawings";
import { ICON_COLORS, ICON_COLOR_KEYS } from "@/features/icons/icon-set";
import { parseIcon } from "@/features/icons/icon-value";
import { IconGlyph, ItemIcon, pictureStyle } from "@/features/icons/item-icon";
import { teamLook, teamVars, type IconTeam } from "@/features/icons/team-look";
import { DatabaseTile } from "@/features/sources/source-bits";
import { BUILT_IN_AGENT_ID } from "@/lib/agents";
import { AgentLogo } from "@/lib/agents/agent-logo";

/*
 * Development only (`/dev/icons`): the colorful icons, light beside dark. Every drawing by name, the
 * left menu, the otter and the agents' pictures, every team folder's box, each kind of file and
 * role through the real FileIcon and NodeIcon, and what people pick beside them.
 */

/** A part of the page, once in light and once in dark. */
function Part({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-md font-semibold text-foreground">{title}</h2>
        <p className="text-xs text-muted-foreground">{note}</p>
      </div>
      <div className="grid grid-cols-2 gap-4">
        {(["light", "dark"] as const).map((mode) => (
          <div key={mode} data-part={`${title}, ${mode}`} className={cn(mode, "min-w-0 rounded-xl border border-border bg-background p-6 text-sm text-foreground")}>
            {children}
          </div>
        ))}
      </div>
    </section>
  );
}

/** The left menu's size, a row's, the line under a title on Home, and the second line of a chat's row. */
const SIZES = [28, 16, 14, 11];

function EveryIcon() {
  return (
    <ul className="grid grid-cols-5 gap-x-2 gap-y-5">
      {COLOR_ICON_NAMES.map((name) => (
        <li key={name} className="flex flex-col items-center gap-2">
          <span className="flex h-9 items-center gap-3.5">
            {SIZES.map((size) => (
              <ColorIcon key={size} name={name} size={size} />
            ))}
          </span>
          <span className="text-[11px]/[14px] text-muted-foreground">{name}</span>
        </li>
      ))}
    </ul>
  );
}

const MENU: { section: MenuSection; label: string }[] = [
  { section: "files", label: "Home" },
  { section: "inbox", label: "Inbox" },
  { section: "chats", label: "Chats" },
  { section: "tasks", label: "Tasks" },
  { section: "design", label: "Designs" },
  { section: "code", label: "Code" },
  { section: "apps", label: "Apps" },
  { section: "routines", label: "Routines" },
  { section: "history", label: "History" },
  { section: "plugins", label: "Plugins" },
];

function Menu() {
  return (
    <div className="flex w-[70px] flex-col items-center gap-2.5 border-r border-border bg-sidebar pb-3">
      <span className="flex h-12 w-[58px] items-center justify-center">
        <OtterLogo />
      </span>
      {MENU.map(({ section, label }) => {
        const selected = section === "files";
        return (
          <span key={section} className={cn("relative flex h-[60px] w-[58px] flex-col items-center justify-center gap-1 rounded-[12px]", selected && "bg-(--selected)")}>
            <span className="flex size-7 items-center justify-center">
              <ColorIcon name={menuIcon(section)} size={28} />
            </span>
            <span className={cn("text-[11px]/[14px] font-medium", !selected && "text-muted-foreground")}>{label}</span>
            {section === "inbox" ? (
              <span className="absolute top-1 left-9 flex h-3.5 w-4 items-center justify-center rounded-[5px] bg-primary text-[10px]/[12px] font-semibold text-primary-foreground">2</span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}

/** Pictures in a row, each over what it is. */
function Captioned({ items }: { items: { caption: string; picture: ReactNode }[] }) {
  return (
    <div className="flex flex-wrap items-end gap-6">
      {items.map(({ caption, picture }) => (
        <span key={caption} className="flex flex-col items-center gap-2 text-[11px]/[14px] text-muted-foreground">
          {picture}
          {caption}
        </span>
      ))}
    </div>
  );
}

function Otter() {
  return (
    <div className="flex flex-col gap-6">
      <Captioned items={[20, 30, 48, 96].map((size) => ({ caption: `Logo, ${size}`, picture: <OtterLogo size={size} /> }))} />
      <Captioned items={[26, 36, 60].map((height) => ({ caption: `With the name, ${height}`, picture: <OtterLockup height={height} /> }))} />
      <Captioned items={[16, 20, 32, 44, 64, 128].map((size) => ({ caption: `App icon, ${size}`, picture: <OtterAppIcon size={size} /> }))} />
    </div>
  );
}

const AGENTS: { name: string; picture: (size: number) => ReactNode }[] = [
  { name: "Otterflo's own", picture: (size) => <AgentAvatar agent={{ id: BUILT_IN_AGENT_ID }} size={size} /> },
  { name: "Another, by its logo", picture: (size) => <AgentLogo agent={{ id: "cursor", logo: "cursor" }} size={size} /> },
  { name: "Another, or agents in general", picture: (size) => <AgentAvatar size={size} /> },
  { name: "Otterflo's own, stopped", picture: (size) => <AgentAvatar agent={{ id: BUILT_IN_AGENT_ID }} size={size} muted /> },
  { name: "Another, stopped", picture: (size) => <AgentAvatar size={size} muted /> },
];

function Agents() {
  return (
    <ul className="flex flex-col gap-3">
      {AGENTS.map(({ name, picture }) => (
        <li key={name} className="flex items-center gap-4">
          <span className="w-48 text-[13px]">{name}</span>
          {[14, 16, 20, 24, 28].map((size) => (
            <span key={size} className="flex size-7 items-center justify-center">
              {picture(size)}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

const TEAMS: { name: string; team: IconTeam }[] = [
  { name: "General", team: { icon: "home", isGeneral: true, color: "saffron" } },
  { name: "Sales", team: { icon: "chart", color: "red" } },
  { name: "Customer Success", team: { icon: "support", color: "violet" } },
  { name: "Development", team: { icon: "code", color: "indigo" } },
  { name: "Marketing", team: { icon: "megaphone", color: "magenta" } },
  { name: "Research", team: { icon: "data", color: "orange" } },
  { name: "Design", team: { icon: "design", color: "indigo" } },
  { name: "Finance", team: { icon: "money", color: "violet" } },
  { name: "Legal", team: { icon: "legal", color: "magenta" } },
  { name: "Operations", team: { icon: "briefcase", color: "red" } },
  ...(["indigo", "violet", "magenta", "red", "orange", "saffron"] as const).map((color) => ({ name: `Any other name, ${color}`, team: { icon: "people", color } })),
  ...ICON_COLOR_KEYS.map((color) => ({ name: `Picked, ${ICON_COLORS[color].label.toLowerCase()}`, team: { icon: "code", customIcon: `icon:of-rocket:${color}`, color: "indigo" } as const })),
  { name: "Picked, an emoji", team: { icon: "code", customIcon: "🦦", color: "indigo" } },
];

function BoxRow({ icon, fact, open, selected, children }: { icon: ReactNode; fact?: string; open?: boolean; selected?: boolean; children: string }) {
  const inside = open === undefined;
  return (
    <div className={cn("flex h-7 items-center gap-[7px] rounded-[9px] pr-2 hover:bg-(--team-selected)", inside ? "pl-5" : "pl-1 font-medium", selected && "bg-(--team-selected)")}>
      <span className="flex size-3.5 shrink-0 text-muted-foreground">{inside ? null : <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={1.75} className="size-3.5" />}</span>
      <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {fact ? <span className="text-xs text-muted-foreground">{fact}</span> : null}
    </div>
  );
}

function TeamFolders() {
  return (
    <div className="grid grid-cols-2 gap-4 rounded-lg bg-sidebar p-2">
      {TEAMS.map(({ name, team }) => (
        <div key={name} data-team={name} style={teamVars(teamLook(team))} className="flex min-w-0 flex-col rounded-[12px] bg-(--team-box) p-[3px]">
          <BoxRow icon={<TeamFolderSquare team={team} />} open>
            {name}
          </BoxRow>
          <BoxRow icon={<RepoFolderIcon />}>acme-app</BoxRow>
          <BoxRow icon={<FileIcon name="roadmap.md" />} fact="Fri" selected>
            roadmap.md
          </BoxRow>
          <BoxRow icon={<FileIcon name="bugs.xlsx" />}>bugs.xlsx</BoxRow>
        </div>
      ))}
    </div>
  );
}

function Rows({ rows }: { rows: { name: string; icon: ReactNode }[] }) {
  return (
    <Tree className="grid grid-cols-3 gap-x-2">
      {rows.map(({ name, icon }) => (
        <TreeRow key={name} icon={icon}>
          {name}
        </TreeRow>
      ))}
    </Tree>
  );
}

const FILES = Object.entries(FILE_EXTENSIONS)
  // A task and a project are roles, not extensions.
  .filter(([kind]) => kind !== "task" && kind !== "project")
  .map(([kind, [extension]]) => ({ name: kind, icon: <FileIcon name={`Sample.${extension ?? "unlisted"}`} /> }));

const ROLES: { name: string; icon: ReactNode }[] = [
  { name: "Folder", icon: <NodeIcon name="Campaigns" role="folder" /> },
  { name: "Projects", icon: <NodeIcon name="projects" role="projects" /> },
  { name: "Project folder", icon: <NodeIcon name="Spring launch" role="projectFolder" /> },
  { name: "Project file", icon: <NodeIcon name="project.md" role="project" /> },
  { name: "Tasks", icon: <NodeIcon name="tasks" role="tasks" /> },
  { name: "Task", icon: <NodeIcon name="MKT-12.md" role="task" /> },
  { name: "In progress", icon: <NodeIcon name="MKT-12.md" role="task" status="in_progress" /> },
  { name: "Design", icon: <NodeIcon name="Homepage" role="design" /> },
  { name: "CAD model", icon: <KindMark kind={{ id: "cad" }} /> },
  { name: "Circuit board", icon: <KindMark kind={{ id: "pcb" }} /> },
  { name: "Skill", icon: <NodeIcon name="Write a post" role="skill" /> },
  { name: "Memory", icon: <NodeIcon name="MEMORY.md" role="memory" /> },
  { name: "Page", icon: <NodeIcon name="roadmap.md" role="page" /> },
  { name: "File", icon: <NodeIcon name="Budget.xlsx" role="file" /> },
  { name: "Repository", icon: <RepoFolderIcon /> },
  { name: "Database", icon: <DatabaseTile /> },
  { name: "From chats", icon: <ColorIcon name={ROLE_DRAWINGS.fromChats} /> },
  { name: "Plugins", icon: <ColorIcon name={ROLE_DRAWINGS.plugins} /> },
  { name: "Picked icon", icon: <ItemIcon icon="icon:of-star:red" fallback={<FileIcon name="Budget.xlsx" />} /> },
  { name: "Picked emoji", icon: <ItemIcon icon="🦦" fallback={<FileIcon name="Budget.xlsx" />} /> },
];

const MARKS: { name: string; kind: WorkspaceIconKind }[] = [
  { name: "Table", kind: "table" },
  { name: "View", kind: "view" },
  { name: "Materialized view", kind: "materialized" },
  { name: "Foreign table", kind: "foreign" },
  { name: "Email", kind: "email" },
  { name: "Dev and chat", kind: "dev_and_chat" },
  { name: "Social", kind: "social" },
  { name: "Ads", kind: "ads" },
  { name: "Analytics", kind: "analytics" },
  { name: "Commerce", kind: "commerce" },
  { name: "Files and data", kind: "files_and_data" },
  { name: "More", kind: "more" },
  { name: "IMAP", kind: "imap" },
];

/** A square picture, as someone would upload one. */
const PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path fill="#8EC5E8" d="M0 0h40v40H0z"/><circle cx="29" cy="11" r="5" fill="#F7D774"/><path fill="#3F7D58" d="M0 30 12 18l9 9 6-6 13 13v6H0z"/></svg>',
)}`;

/** Someone's picks between colorful icons, each `size` pixels wide: what stands beside what in a list. */
const PICKED: { name: string; icon: (size: number) => ReactNode }[] = [
  { name: "Folder", icon: (size) => <ColorIcon name="folder" size={size} /> },
  { name: "Picked, a mark", icon: (size) => <IconGlyph value={parseIcon("icon:of-star:red")!} size={size} /> },
  { name: "Page", icon: (size) => <ColorIcon name="doc" size={size} /> },
  { name: "Picked, an outline", icon: (size) => <IconGlyph value={parseIcon("icon:rocket:blue")!} size={size} /> },
  { name: "Sheet", icon: (size) => <ColorIcon name="sheets" size={size} /> },
  { name: "Picked, an emoji", icon: (size) => <IconGlyph value={parseIcon("🚀")!} size={size} /> },
  { name: "Development", icon: (size) => <ColorIcon name="rocket" size={size} /> },
  {
    name: "Picked, a picture",
    icon: (size) => (
      <span className="flex items-center justify-center" style={{ width: size, height: size }}>
        <img src={PICTURE} alt="" className="max-w-none shrink-0 object-cover" style={pictureStyle(size)} />
      </span>
    ),
  },
  { name: "Design", icon: (size) => <ColorIcon name="designs" size={size} /> },
];

function Picked() {
  return (
    <div className="flex flex-col gap-5">
      {[12, 14, 16, 20, 28, 40].map((size) => (
        <div key={size} className="flex items-center gap-4">
          <span className="w-6 text-[11px]/[14px] text-muted-foreground">{size}</span>
          {PICKED.map(({ name, icon }) => (
            <span key={name} className="flex w-10 justify-center">
              {icon(size)}
            </span>
          ))}
        </div>
      ))}
      <Rows rows={PICKED.map(({ name, icon }) => ({ name, icon: icon(16) }))} />
    </div>
  );
}

/** Slots with their edge drawn: an icon reaches past a small one, and fits a large one. */
function Slots() {
  return (
    <div className="flex flex-col gap-5">
      {(["folder", "doc", "rocket"] as const).map((name) => (
        <div key={name} className="flex items-end gap-5">
          {[11, 12, 14, 16, 18, 20, 22, 24, 28, 32, 48].map((size) => (
            <span key={size} className="flex flex-col items-center gap-2 text-[11px]/[14px] text-muted-foreground">
              <span className="flex outline-1 outline-dashed outline-muted-foreground/50" style={{ width: size, height: size }}>
                <ColorIcon name={name} size={size} />
              </span>
              {size}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

export function IconsGallery() {
  return (
    <div className="flex min-h-screen flex-col gap-10 bg-muted/40 p-8">
      <h1 className="text-lg font-semibold text-foreground">Icons</h1>
      <Part title="Every icon" note="At 28, 16, 14 and 11 pixels: the left menu, a row, the line under a title on Home, and the second line of a chat's row.">
        <EveryIcon />
      </Part>
      <Part title="The left menu" note="Each section's icon, with the logo.">
        <Menu />
      </Part>
      <Part title="The otter" note="The logo has its smile from 40 pixels on. With the name, it is a page's own heading. On its light tile it is the app, beside another app or a computer.">
        <Otter />
      </Part>
      <Part title="Agents" note="Where people have their picture. A plain face stands for an agent without a logo of its own, and for agents in general.">
        <Agents />
      </Part>
      <Part title="Team folders" note="The icon and the box go by what the team is, then by its color. A picked icon stays, and gives the box its color. The last row but one is selected.">
        <TeamFolders />
      </Part>
      <Part title="Files" note="One of each kind, through FileIcon.">
        <Rows rows={FILES} />
      </Part>
      <Part title="Folders, work and places" note="By their role. A task's status, a picked icon and an emoji stay as they are.">
        <Rows rows={ROLES} />
      </Part>
      <Part title="Picked" note="What people pick for a file or a folder is as large as the colorful icons around it: a mark, an outline, an emoji and a picture, in slots of 12 to 40 pixels and in rows.">
        <Picked />
      </Part>
      <Part title="Tables and kinds of plugins" note="Marks of their own, where there is no colorful icon.">
        <Rows rows={MARKS.map(({ name, kind }) => ({ name, icon: <WorkspaceIcon kind={kind} /> }))} />
      </Part>
      <Part title="Slots" note="The dashes are the slot's edge. Nothing right around an icon may clip it.">
        <Slots />
      </Part>
    </div>
  );
}
