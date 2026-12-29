import { useQuery } from "@tanstack/react-query";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Tag } from "@otterflo/ui/components/tag";
import { HugeiconsIcon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useCanWrite } from "@/features/files/use-teams";
import { canManageWorkspace } from "@/features/settings/permissions";
import type { Team } from "@/lib/api/types";
import { stateChip } from "./model";
import { skillPlaces, type SkillPlace } from "./places";
import type { Skill, SkillScope } from "./types";

/*
 * Small pieces the skills screens share: the tag of a skill that isn't plainly on, the icon of the
 * place it lives in, and the "Lives in" picker.
 */

/** Off, Needs a look, No description: nothing for a skill that's plainly on. Only what waits for the person reading is amber. */
export function StateTag({ skill }: { skill: Pick<Skill, "state" | "description" | "canEdit"> }) {
  const chip = stateChip(skill);
  return chip ? <Tag tone={skill.state === "held" && skill.canEdit ? "amber" : "gray"}>{chip.label}</Tag> : null;
}

/** The place's own icon: a team folder's, two people for everyone, the lock for Private. */
export function PlaceIcon({ scope, team, size = 16 }: { scope: SkillScope; team?: Team | null; size?: number }) {
  if (scope === "personal") return <ColorIcon name="private" size={size} />;
  if (scope === "workspace") return <HugeiconsIcon icon={UserMultipleIcon} strokeWidth={1.75} aria-hidden style={{ width: size, height: size }} className="shrink-0 text-muted-foreground" />;
  return <TeamFolderSquare team={team ?? undefined} size={size} />;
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
      <PlaceIcon scope={place.target.scope} team={place.team} />
      <span className="truncate">{place.label}</span>
    </span>
  );
}
