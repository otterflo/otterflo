import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { UserMultipleIcon } from "@otterflo/ui/lib/icons";
import type { Team } from "@/lib/api/types";
import { TeamFolderSquare } from "@/features/files/file-icon";

/** "Used by everyone", "Used by Customer data": who can use a database is who can open the team folder it is in. */
export const usedBy = (folder: { name: string }, team: Pick<Team, "isGeneral"> | undefined): string => (team?.isGeneral ? "Used by everyone" : `Used by ${folder.name}`);

const people = ({ isGeneral, memberCount }: Pick<Team, "isGeneral" | "memberCount">) =>
  isGeneral ? "Everyone" : `${memberCount.toLocaleString("en-US")} ${memberCount === 1 ? "person" : "people"}`;

/** Every team folder, with how many people it has. General comes first. */
export const foldersInOrder = (teams: readonly Team[] | undefined): Team[] => [...(teams ?? [])].sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral) || a.name.localeCompare(b.name));

/** Whose database it is, and the menu that moves it to another team folder. */
export function FolderChoice({
  teams,
  value,
  onPick,
  label,
  disabled = false,
  align = "end",
}: {
  teams: readonly Team[];
  value: string | null;
  onPick: (team: Team) => void;
  /** The words on the button. */
  label: string;
  disabled?: boolean;
  /** Which of its edges the menu lines up with. */
  align?: "start" | "end";
}) {
  const team = teams.find((each) => each.id === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={
          <ChoiceButton size="lg" icon={team && !team.isGeneral ? <TeamFolderSquare team={team} size={14} /> : UserMultipleIcon}>
            {label}
          </ChoiceButton>
        }
      />
      <DropdownMenuContent align={align} className="w-72 max-w-(--available-width)">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Whoever can open the team folder can use it</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            aria-label="Team folder"
            value={value}
            onValueChange={(id: string) => {
              const next = teams.find((each) => each.id === id);
              if (next && next.id !== value) onPick(next);
            }}
          >
            {teams.map((each) => (
              <DropdownMenuRadioItem key={each.id} value={each.id} closeOnClick>
                <TeamFolderSquare team={each} size={16} />
                <span className="min-w-0 flex-1 truncate">{each.name}</span>
                <span className="shrink-0 pl-3 text-xs text-muted-foreground">{people(each)}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
