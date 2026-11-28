import type { ReactNode } from "react";
import {
  DatabaseIcon,
  Folder01Icon,
  FolderGitIcon,
  HugeiconsIcon,
  Key01Icon,
  Link01Icon,
  RepeatIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team, WorkspaceSummary } from "@/lib/api/types";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { pathParts, secretKind, useChips } from "./format";
import type { Secret, SecretScope } from "./types";

/*
 * The small pieces W117a–c share: a secret's tile, where it works as a chip, and which runs may
 * use it as chips.
 */

/** A team as the chips need it: its square's color and icon. */
export interface ScopeTeam {
  id: string;
  name: string;
  color: Team["color"];
  icon?: string | null;
  isGeneral?: boolean;
}

const KIND_ICONS = { key: Key01Icon, database: DatabaseIcon, link: Link01Icon } as const;

/** A 32 gray tile with a key, a database or a link (W117a), by the secret's name. */
export function SecretTile({ name }: { name: string }) {
  return (
    <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
      <HugeiconsIcon icon={KIND_ICONS[secretKind(name)]} strokeWidth={1.5} className="size-[17px] text-foreground" />
    </span>
  );
}

/** A path as gray lead and ink last name: `Development /` `web`. */
export function PathText({ path, className }: { path: string; className?: string }) {
  const { lead, last } = pathParts(path);
  return (
    <span className={cn("flex min-w-0 items-center gap-[5px]", className)}>
      {lead ? <span className="shrink-0 text-muted-foreground">{lead}</span> : null}
      <span className="truncate font-medium text-foreground">{last}</span>
    </span>
  );
}

/** What leads a scope: the workspace's square, a team folder's square, a repo or a folder. */
export function ScopeMark({
  scope,
  workspace,
  team,
}: {
  scope: SecretScope;
  workspace: Pick<WorkspaceSummary, "name" | "logo" | "color">;
  team: ScopeTeam | null | undefined;
}) {
  if (scope.kind === "workspace") return <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} />;
  if (scope.kind === "repo") return <HugeiconsIcon icon={FolderGitIcon} strokeWidth={1.6} aria-hidden className="size-3.5 shrink-0 text-foreground" />;
  // A team folder itself shows its square; a folder below it, a folder.
  if (team && scope.path.split("/").filter(Boolean).length === 1) return <TeamFolderSquare team={team} size={16} />;
  return <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.6} aria-hidden className="size-3.5 shrink-0 text-foreground" />;
}

/** W117a's Works in chip: 24 high, a hairline, the mark and the path. */
export function ScopeChip({
  scope,
  workspace,
  team,
}: {
  scope: SecretScope;
  workspace: Pick<WorkspaceSummary, "name" | "logo" | "color">;
  team: ScopeTeam | null | undefined;
}) {
  return (
    <span className="flex h-6 max-w-full min-w-0 items-center gap-[5px] rounded-sm border border-border pr-2 pl-[5px] text-xs">
      <ScopeMark scope={scope} workspace={workspace} team={team} />
      {scope.kind === "workspace" ? (
        <span className="truncate font-medium text-foreground">Whole workspace</span>
      ) : scope.path ? (
        <PathText path={scope.path} />
      ) : (
        <span className="truncate text-muted-foreground">{scope.kind === "repo" ? `${scope.repo} · not in Files` : "Gone"}</span>
      )}
    </span>
  );
}

function Chip({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "agent" }) {
  return (
    <span
      className={cn(
        "flex h-[22px] max-w-full min-w-0 items-center gap-1 rounded-[5px] px-[7px] text-xs",
        tone === "agent" ? "bg-agent-tint text-agent-foreground" : "bg-muted text-foreground",
      )}
    >
      {children}
    </span>
  );
}

/** W117a's "Runs that may use it": Tasks, Check fixes, routines, Chats with "asks first". */
export function UseChips({ secret }: { secret: Pick<Secret, "uses" | "routines"> }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {useChips(secret).map((chip, index) => (
        <Chip key={`${chip.label}-${index}`} tone={chip.asks ? "agent" : "muted"}>
          {chip.routine ? <HugeiconsIcon icon={RepeatIcon} strokeWidth={2} aria-hidden className="size-3 shrink-0" /> : null}
          <span className="truncate">{chip.label}</span>
        </Chip>
      ))}
    </span>
  );
}
