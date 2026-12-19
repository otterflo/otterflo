import { useQuery } from "@tanstack/react-query";
import { AgentLogo } from "@/lib/agents";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Badge } from "@otterflo/ui/components/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { CheckmarkBadge01Icon, GithubIcon, HugeiconsIcon, LockIcon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useCanWrite } from "@/features/files/use-teams";
import { canManageWorkspace } from "@/features/settings/permissions";
import { sourceWord, stateChip } from "./model";
import { skillPlaces, type SkillPlace } from "./places";
import type { Skill, SkillAuthor, SkillSource } from "./types";

/*
 * Small pieces the skills screens share: who made a skill as a mark and a word, the chip a skill
 * shows when it isn't plainly on, and the "Lives in" picker.
 */

/** A person's initials, or the agent's sparkle tile: who made a change. */
export function AuthorMark({ by, size = "xs" }: { by: SkillAuthor | null | undefined; size?: "xs" | "sm" }) {
  if (by?.agent) return <AgentLogo agent={{ id: by.agent.id, logo: by.agent.id }} size={size === "xs" ? 16 : size === "sm" ? 20 : 24} />;
  return (
    <Avatar size={size === "xs" ? "2xs" : "xs"} aria-label={by?.name ?? "Someone"}>
      <AvatarFallback>{initials(by?.name ?? "?")}</AvatarFallback>
    </Avatar>
  );
}

/** Where a skill came from as a small mark and word: "Sam Taylor", "Claude Code for Alex", "GitHub", "Uploaded". */
export function SourceMark({ source, className }: { source: SkillSource; className?: string }) {
  const from = source.importedFrom;
  const mark =
    source.kind === "import" ? (
      <HugeiconsIcon icon={from?.kind === "upload" ? Upload04Icon : from?.kind === "catalog" ? CheckmarkBadge01Icon : GithubIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
    ) : (
      <AuthorMark by={source.by} />
    );
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground", className)}>
      {mark}
      <span className="truncate">{sourceWord(source)}</span>
    </span>
  );
}

/** Off, Needs a look, No description: nothing for a skill that's plainly on. */
export function StateChip({ skill }: { skill: Pick<Skill, "state" | "description"> }) {
  const chip = stateChip(skill);
  if (!chip) return null;
  return (
    <Badge variant={chip.tone === "warning" ? "warning" : "secondary"} className="shrink-0">
      {chip.label}
    </Badge>
  );
}

/** Where a skill lives, as its page and its rows show it: the teamspace's square, or the lock for Private. */
export function WhereMark({ skill, workspaceName }: { skill: Pick<Skill, "scope" | "team" | "project">; workspaceName: string }) {
  const { workspace } = useActiveWorkspace();
  const teams = useQuery(teamsQuery(workspace.id));
  const team = skill.team ? teams.data?.find((item) => item.id === skill.team?.id) : undefined;
  if (skill.scope === "personal") {
    return (
      <span className="inline-flex items-center gap-1.5">
        <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
        Just for you
      </span>
    );
  }
  if (skill.scope === "workspace") return <span>{workspaceName}</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <TeamFolderSquare team={team ?? (skill.team ? { name: skill.team.name, color: "indigo" } : null)} size={16} />
      <span className="truncate">{[skill.team?.name, skill.project?.name].filter(Boolean).join(" · ")}</span>
    </span>
  );
}

/** The places this person can put a skill. */
export function useSkillPlaces(): SkillPlace[] {
  const { workspace } = useActiveWorkspace();
  const teams = useQuery(teamsQuery(workspace.id));
  const canWrite = useCanWrite();
  return skillPlaces({
    teams: teams.data ?? [],
    canManage: canManageWorkspace(workspace.role),
    canWrite: (team) => canWrite(team.rootId),
    workspaceName: workspace.name,
  });
}

/** "Lives in": How we work, the teamspaces the person can write, Private. */
export function PlacePicker({
  places,
  value,
  onChange,
  labelId,
  disabled,
  className,
}: {
  places: readonly SkillPlace[];
  value: SkillPlace | null;
  onChange: (place: SkillPlace) => void;
  labelId: string;
  disabled?: boolean;
  className?: string;
}) {
  const byKey = new Map(places.map((place) => [place.key, place]));
  return (
    <Select
      value={value?.key ?? null}
      disabled={disabled}
      onValueChange={(key) => {
        const place = byKey.get(String(key));
        if (place) onChange(place);
      }}
      items={Object.fromEntries(places.map((place) => [place.key, place.label]))}
    >
      <SelectTrigger aria-labelledby={labelId} className={cn("w-full", className)}>
        <SelectValue placeholder="Pick a place">{(key: string | null) => (key && byKey.get(key) ? <PlaceLabel place={byKey.get(key)!} /> : <span className="text-muted-foreground">Pick a place</span>)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {places.map((place) => (
          <SelectItem key={place.key} value={place.key}>
            <PlaceLabel place={place} />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function PlaceLabel({ place }: { place: SkillPlace }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {place.team ? (
        <TeamFolderSquare team={place.team} size={16} />
      ) : place.target.scope === "personal" ? (
        <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />
      ) : null}
      <span className="truncate">{place.label}</span>
    </span>
  );
}
