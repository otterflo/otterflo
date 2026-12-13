import { useState, type ReactNode } from "react";
import { AgentSparkleIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { AskBox, type AskScopeOption } from "./ask-box";
import { Dawn } from "./dawn";
import { StartLinks } from "./start-links";
import type { AskSuggestion } from "./suggestions";
import { useAsk } from "./use-ask";

/*
 * The top of Home and of a teamspace's page (3QSS-0, 3SGX-0): the greeting (Home), the ask box in
 * its scope, three suggestions, and the ways to start something. Centered, as on the boards: 840
 * ask box, 32 between the parts. Home (First Light) has the dawn along its top and the greeting in
 * Inter at the display size, 44/50, with the person's name in blue.
 */

export const WORKSPACE_SCOPE = "workspace";

/**
 * The hero's height (the founder, 2026-12-08: "3/4 for height"): at least three quarters of the
 * page's scroll area, which must be its parent (a flex column with a set height), with its content
 * centered, so the section after it peeks into the bottom quarter. A pane too short for that gets
 * the content's height and the padding; nothing is clipped.
 */
export const HERO_HEIGHT = "min-h-[75%] shrink-0 justify-center py-10";

/**
 * Home's hero with the dawn: the same three quarters, the dawn at its top (touching the scroll
 * area's top and sides, which it must be the first child of, with `px-8 pt-10`), and the content
 * centered in the room below it.
 */
export const DAWN_HERO_HEIGHT = "min-h-[75%] shrink-0 pb-2";

/** "Good morning, Alex": the greeting with the name in the primary blue (First Light). */
export function GreetingTitle({ lead, name }: { lead: string; name: string | null }) {
  if (!name) return <>{lead}</>;
  return (
    <>
      {lead}, <span className="text-primary">{name}</span>
    </>
  );
}

/** The team folder’s mark in the scope chip and its menu. */
const teamMark = (team: Pick<Team, "color" | "icon" | "customIcon" | "isGeneral" | "name">) => <TeamFolderSquare team={team} size={16} />;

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
  dawn = false,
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
  /** Home: the dawn along the top (use with `DAWN_HERO_HEIGHT`). */
  dawn?: boolean;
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
    <section aria-label="Ask" className={cn("flex flex-col items-center gap-8", className)}>
      {dawn ? (
        <>
          <Dawn className="-mx-8 -mt-10 -mb-3.5 shrink-0 self-stretch" />
          {/* The room left over goes half above the content and half under it. */}
          <div aria-hidden className="-mt-8 flex-1" />
        </>
      ) : null}
      {title || line ? (
        <div className="flex max-w-[720px] flex-col items-center gap-2 text-center wrap-anywhere">
          {title ? <h1 className="text-[44px] leading-[50px] font-semibold tracking-[-0.035em] text-foreground">{title}</h1> : null}
          {line ? <p className="text-md leading-[26px] text-muted-foreground">{line}</p> : null}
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
        <ul aria-label="Suggestions" className="flex max-w-full flex-wrap items-center justify-center gap-2">
          {suggestions.map((suggestion) => (
            <li key={suggestion.text} className="min-w-0 max-w-full">
              <button
                type="button"
                onClick={() => {
                  ask.setText(suggestion.text);
                  if (!fixedTeam) setPicked(suggestion.scope?.teamId && teams?.some((each) => each.id === suggestion.scope!.teamId) ? suggestion.scope.teamId : WORKSPACE_SCOPE);
                  setFocusAgain((previous) => previous + 1);
                }}
                className="flex min-h-8 max-w-full items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-left text-xs font-medium wrap-anywhere text-foreground outline-none hover:bg-accent focus-visible:border-border-focus"
              >
                <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                {suggestion.text}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <StartLinks lead={start.lead} folderId={start.folderId} teamId={start.teamId} />
      {dawn ? <div aria-hidden className="-mt-8 flex-1" /> : null}
    </section>
  );
}
