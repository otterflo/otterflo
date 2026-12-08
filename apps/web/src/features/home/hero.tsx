import { useState, type ReactNode } from "react";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { teamIconFor } from "@/lib/teams/team-icons";
import { AskBox, HERO_WIDTH, Sparkle, type AskScopeOption } from "./ask-box";
import { StartLinks } from "./start-links";
import type { AskSuggestion } from "./suggestions";
import { useAsk } from "./use-ask";

/*
 * The top of Home and of a teamspace's page (3QSS-0, 3SGX-0): the greeting (Home), the ask box in
 * its scope, three suggestions, and the ways to start something. Centered, as on the boards: 42/50
 * greeting, the ask box three quarters of the pane wide (`HERO_WIDTH`, at most 1280) with the
 * suggestions (wrapping) and the ways to start centered under it in the same width, 32 between
 * the parts. The hero is a container as wide as the pane: its page puts it outside its padding.
 */

export const WORKSPACE_SCOPE = "workspace";

const teamMark = (team: Pick<Team, "color" | "icon" | "isGeneral" | "name">) => (
  <TeamSquare color={team.color} icon={teamIconFor(team)} size={16} label={team.name} />
);

export function AskHero({
  title,
  line,
  placeholder,
  workspaceName,
  teams,
  fixedTeam,
  suggestions,
  canUse,
  start,
  uploadFolderId,
  focusKey,
  className,
}: {
  title?: ReactNode;
  line?: ReactNode;
  placeholder: string | ((team: Team | null) => string);
  workspaceName: string;
  /** The teamspaces the person can ask in (Home); the chip opens a menu of them. */
  teams?: readonly Team[];
  /** A teamspace's page: always that teamspace. */
  fixedTeam?: Team;
  suggestions: readonly AskSuggestion[];
  /** "Can use HubSpot and Gmail", for a teamspace. */
  canUse?: (team: Team) => string | null;
  start: { lead: string; folderId: string | null; teamId?: string | null };
  uploadFolderId: string | null;
  focusKey?: number | string | null;
  className?: string;
}) {
  const ask = useAsk(uploadFolderId);
  const [picked, setPicked] = useState<string>(fixedTeam?.id ?? WORKSPACE_SCOPE);
  const [focusAgain, setFocusAgain] = useState(0);
  const team = fixedTeam ?? teams?.find((each) => each.id === picked) ?? null;
  const scope: AskScopeOption = team ? { id: team.id, label: team.name, mark: teamMark(team) } : { id: WORKSPACE_SCOPE, label: `All of ${workspaceName}` };
  const scopes: AskScopeOption[] | undefined = fixedTeam
    ? undefined
    : [{ id: WORKSPACE_SCOPE, label: `All of ${workspaceName}` }, ...(teams ?? []).map((each) => ({ id: each.id, label: each.name, mark: teamMark(each) }))];

  return (
    <section aria-label="Ask" className={cn("@container flex w-full flex-col items-center gap-8", className)}>
      {title || line ? (
        <div className="flex flex-col items-center gap-2 text-center">
          {title ? <h1 className="text-[42px] leading-[50px] font-bold tracking-[-0.02em] text-foreground">{title}</h1> : null}
          {line ? <p className="text-[17px] leading-[26px] text-muted-foreground">{line}</p> : null}
        </div>
      ) : null}
      <AskBox
        value={ask.text}
        onChange={ask.setText}
        onSubmit={() => ask.submit(team?.rootId ?? null)}
        placeholder={typeof placeholder === "function" ? placeholder(team) : placeholder}
        scope={scope}
        scopes={scopes}
        onScope={setPicked}
        canUse={team && canUse ? canUse(team) : null}
        files={ask.files}
        onAttach={uploadFolderId ? ask.attach : undefined}
        onRemoveFile={ask.removeFile}
        sending={ask.uploading}
        focusKey={focusAgain || focusKey}
      />
      {suggestions.length > 0 ? (
        <ul aria-label="Suggestions" className={cn(HERO_WIDTH, "flex flex-wrap items-center justify-center gap-2")}>
          {suggestions.map((suggestion) => (
            <li key={suggestion.text} className="max-w-full">
              <button
                type="button"
                onClick={() => {
                  ask.setText(suggestion.text);
                  if (!fixedTeam) setPicked(suggestion.scope?.teamId && teams?.some((each) => each.id === suggestion.scope!.teamId) ? suggestion.scope.teamId : WORKSPACE_SCOPE);
                  setFocusAgain((previous) => previous + 1);
                }}
                className="flex h-8 max-w-full items-center gap-1.5 rounded-full border border-border px-3 text-[13px] leading-[18px] font-medium text-foreground outline-none hover:bg-accent focus-visible:border-border-focus"
              >
                <Sparkle className="text-primary" />
                <span className="truncate">{suggestion.text}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <StartLinks lead={start.lead} folderId={start.folderId} teamId={start.teamId} className={HERO_WIDTH} />
    </section>
  );
}
