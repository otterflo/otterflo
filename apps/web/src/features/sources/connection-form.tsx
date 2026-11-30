import { useState } from "react";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { HugeiconsIcon, Link01Icon, SquareLock02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { hidePassword } from "./connect";

/*
 * Parts of the connect page (W37) that Access reuses: the connection string and the team
 * folder cards.
 */

/** The connection string. Its password shows as dots once the field loses focus. */
export function ConnectionField({
  id,
  value,
  onChange,
  invalid,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <InputGroup size="default" className="h-8">
      <InputGroupAddon>
        <HugeiconsIcon icon={Link01Icon} strokeWidth={1.75} className="size-3.5" />
      </InputGroupAddon>
      <InputGroupInput
        id={id}
        value={focused ? value : hidePassword(value)}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder="postgresql://otterflo_reader:password@db.example.com:5432/prod"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
      />
      <InputGroupAddon align="end" className="text-xs">
        <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} className="size-3" />
        Encrypted
      </InputGroupAddon>
    </InputGroup>
  );
}

/** One card per team folder (W37, step 3): who can read the folder can query the database. */
export function FolderPicker({
  teams,
  value,
  onChange,
  label,
}: {
  teams: readonly Team[];
  value: string | null;
  onChange: (teamId: string) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
      {teams.map((team) => {
        const checked = team.id === value;
        return (
          <label
            key={team.id}
            className={cn(
              "flex cursor-default flex-col gap-2 rounded-xl border px-3 py-2.5 transition-colors",
              checked
                ? "border-primary bg-tint has-[:focus-visible]:bg-tint-hover"
                : "border-border bg-background hover:bg-accent has-[:focus-visible]:border-border-focus has-[:focus-visible]:bg-accent",
            )}
          >
            <input type="radio" className="sr-only" name={label} value={team.id} checked={checked} onChange={() => onChange(team.id)} />
            <span className="flex items-center gap-2">
              <TeamFolderSquare team={team} size={20} />
              <span className={cn("min-w-0 flex-1 truncate text-sm font-medium", checked ? "text-tint-foreground" : "text-foreground")}>{team.name}</span>
              <span
                aria-hidden
                className={cn(
                  "flex size-3.5 shrink-0 items-center justify-center rounded-full border",
                  checked ? "border-primary bg-primary" : "border-border-focus",
                )}
              >
                {checked ? <span className="size-1.5 rounded-full bg-white" /> : null}
              </span>
            </span>
            <span className="text-xs text-muted-foreground">
              {team.isGeneral ? "Everyone in the workspace" : `${team.memberCount} ${team.memberCount === 1 ? "person" : "people"}`}
            </span>
          </label>
        );
      })}
    </div>
  );
}
