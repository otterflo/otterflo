/**
 * The pages of Settings: their groups, their order, and who sees which. Plain data, for everything
 * that lists them: the side panel, "Settings" in a page's top row while that panel is hidden, and
 * ⌘K. Every address opens its page whoever types it; the page says what a person can't do there.
 */
import {
  Analytics01Icon,
  BookOpen01Icon,
  ChartColumnIcon,
  CloudIcon,
  ComputerIcon,
  ConnectIcon,
  CpuIcon,
  CreditCardIcon,
  Folder01Icon,
  FolderCodeIcon,
  HardDriveIcon,
  Key01Icon,
  LaptopIcon,
  Layers01Icon,
  Link01Icon,
  NoteEditIcon,
  PaintBoardIcon,
  Route01Icon,
  SecurityCheckIcon,
  Settings01Icon,
  SquareLock01Icon,
  UserCircleIcon,
  UserMultipleIcon,
  Wallet01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import type { CloudMode } from "@/features/cloud/types";
import { workspaceRelativePath, type SettingsPage } from "@/lib/links";

/** What decides which pages somebody sees. What hasn't been answered yet counts as no. */
export interface SettingsViewer {
  /** An owner or an admin of the workspace. */
  manages: boolean;
  /** One of the server's own admins (`serverAdmin` in GET /v1/me). */
  serverAdmin: boolean;
  /** Otterflo's own server, or somebody's (contracts/plans-and-billing.md, contracts/cloud-services.md). */
  server: CloudMode | null;
  /** The server gives people a cloud machine of their own (contracts/agent-runs.md). */
  machines: boolean;
  /** In the Otterflo app, what a workspace is on this computer. Null in a browser. */
  computer: "drives" | "folders" | null;
}

export interface SettingsEntry {
  page: SettingsPage;
  label: string;
  /** A thin icon, or the logo of what the page is about. */
  icon: IconSvgElement | "claude-code";
  /** What people call what is on it, where its name doesn't say so: ⌘K finds the page by these too. Lower case. */
  also?: string;
}

export interface SettingsGroup {
  label: string;
  entries: readonly SettingsEntry[];
}

/** `shown`: for whom; without it, for everyone. */
const GROUPS: readonly { label: string; entries: readonly (SettingsEntry & { shown?: (viewer: SettingsViewer) => boolean })[] }[] = [
  {
    label: "You",
    entries: [
      { page: "account", label: "Account", icon: UserCircleIcon, also: "name email password sign-in devices effort" },
      { page: "look", label: "Look", icon: PaintBoardIcon, also: "appearance theme light mode dark mode more detail" },
      { page: "connected-accounts", label: "Connected accounts", icon: Link01Icon, also: "github" },
      { page: "runs", label: "Where runs go", icon: Route01Icon },
      { page: "machine", label: "Cloud machine", icon: CloudIcon, shown: (viewer) => viewer.machines },
    ],
  },
  {
    label: "This computer",
    entries: [
      { page: "this-mac", label: "Overview", icon: LaptopIcon, also: "this computer", shown: (viewer) => viewer.computer !== null },
      { page: "this-mac/drives", label: "Drives", icon: HardDriveIcon, also: "finder sync", shown: (viewer) => viewer.computer === "drives" },
      { page: "this-mac/drives", label: "Folders", icon: FolderCodeIcon, also: "sync", shown: (viewer) => viewer.computer === "folders" },
      { page: "this-mac/claude-code", label: "Claude Code", icon: "claude-code", shown: (viewer) => viewer.computer !== null },
    ],
  },
  {
    label: "Workspace",
    entries: [
      { page: "workspace", label: "General", icon: Settings01Icon, also: "workspace name workspace url workspace id leave" },
      { page: "members", label: "Members", icon: UserMultipleIcon, also: "people invite roles owners admins" },
      { page: "teams", label: "Team Folders", icon: Folder01Icon },
    ],
  },
  {
    label: "Access",
    entries: [
      { page: "api-keys", label: "API keys and agents", icon: Key01Icon, also: "connect an agent mcp tokens" },
      { page: "plugins", label: "Plugins", icon: ConnectIcon },
      { page: "secrets", label: "Secrets", icon: SquareLock01Icon, also: "environment variables" },
      { page: "models", label: "Models", icon: CpuIcon, also: "providers dictation" },
      { page: "runners", label: "Runners", icon: ComputerIcon, shown: (viewer) => viewer.manages },
      { page: "agent-rules", label: "Agent rules", icon: SecurityCheckIcon, also: "permissions approvals tools modes" },
      { page: "agents", label: "Agent instructions", icon: NoteEditIcon, also: "agents.md" },
      { page: "memory", label: "Memory", icon: Layers01Icon },
      { page: "skills", label: "Skills", icon: BookOpen01Icon },
    ],
  },
  {
    label: "Spend",
    entries: [
      { page: "usage", label: "Usage", icon: ChartColumnIcon, also: "costs spending tokens" },
      { page: "budgets", label: "Budgets", icon: Wallet01Icon, also: "limits spending prices" },
      { page: "billing", label: "Billing", icon: CreditCardIcon, also: "plan credit invoices payment", shown: (viewer) => viewer.server === "hosted" },
    ],
  },
  {
    label: "Server",
    entries: [
      { page: "otterflo-cloud", label: "Otterflo Cloud", icon: CloudIcon, also: "storage backup", shown: (viewer) => viewer.server === "self_hosted" },
      { page: "scoreboard", label: "Scoreboard", icon: Analytics01Icon, shown: (viewer) => viewer.serverAdmin },
    ],
  },
];

/** The pages this person sees, in their groups. A group with nothing to see isn't there. */
export function settingsFor(viewer: SettingsViewer): SettingsGroup[] {
  return GROUPS.map((group) => ({ label: group.label, entries: group.entries.filter((entry) => entry.shown?.(viewer) ?? true) })).filter(
    (group) => group.entries.length > 0,
  );
}

/** The part of an address after `/settings/`: `members`, `runners/build-server-4f0e`. Empty outside Settings. */
export function settingsPath(pathname: string): string {
  return /^\/settings\/(.+?)\/*$/.exec(workspaceRelativePath(pathname))?.[1] ?? "";
}

/**
 * The page a path of `settingsPath` belongs to: itself, or for a page under a page the one that leads
 * to it, such as Runners for one runner. Of `groups` first, whose names are this person's; else of
 * every page there is, for somebody who typed the address of one they don't see.
 */
export function settingsEntry(path: string, groups: readonly SettingsGroup[]): SettingsEntry | null {
  let found: SettingsEntry | null = null;
  for (const entry of [...groups, ...GROUPS].flatMap((group): readonly SettingsEntry[] => group.entries)) {
    const holds = path === entry.page || path.startsWith(`${entry.page}/`);
    if (holds && (!found || entry.page.length > found.page.length)) found = entry;
  }
  return found;
}
