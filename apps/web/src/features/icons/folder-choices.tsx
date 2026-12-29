import { useState } from "react";
import { FirstLightTeamIcon, type TeamIconName } from "@otterflo/ui/components/first-light-team-icon";
import { HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { searchFolderIcons } from "./folder-catalog";
import { teamIconColor, type IconColorKey } from "./icon-set";

type Props = {
  name?: TeamIconName;
  color: IconColorKey;
  onSelect: (name: TeamIconName) => void;
};

/** Shared by folder rows, Team Folders and the interactive gallery. */
export function FolderChoices({ name, color, onSelect }: Props) {
  const [query, setQuery] = useState("");
  const groups = searchFolderIcons(query);
  const searching = Boolean(query.trim());
  const ink = teamIconColor(color);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label className="flex h-8 items-center gap-2 rounded-md bg-muted px-2.5 text-muted-foreground focus-within:ring-1 focus-within:ring-border-focus">
        <HugeiconsIcon icon={Search01Icon} size={14} aria-hidden />
        <input
          type="search"
          placeholder="Search teams, industries or icons"
          aria-label="Search teams, industries or icons"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none"
        />
      </label>
      <div key={query} role="group" aria-label="Otterflo icons" className="max-h-64 space-y-3 overflow-y-auto overscroll-contain">
        {groups.map(({ title, icons }) => (
          <section key={title}>
            <h3 className="mb-1 px-1.5 text-xs font-medium text-muted-foreground">{title}</h3>
            <div className={searching ? "flex flex-col" : "grid grid-cols-8 gap-[3px]"}>
              {icons.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={cn(
                    "flex h-[34px] min-w-0 items-center rounded-md outline-none hover:bg-accent focus-visible:bg-accent aria-pressed:bg-selected aria-pressed:focus-visible:bg-selected-hover",
                    searching ? "gap-3 px-2 text-[13px]" : "justify-center",
                  )}
                  aria-label={label}
                  title={label}
                  aria-pressed={name === id}
                  onClick={() => onSelect(id)}
                >
                  <FirstLightTeamIcon name={id} size={20} style={{ color: ink }} />
                  {searching && <span className="truncate">{label}</span>}
                </button>
              ))}
            </div>
          </section>
        ))}
        {!groups.length && <p role="status" className="py-5 text-center text-xs text-muted-foreground">No matching icons.</p>}
      </div>
    </div>
  );
}

