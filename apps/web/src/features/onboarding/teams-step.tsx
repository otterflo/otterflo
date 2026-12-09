import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Switch } from "@otterflo/ui/components/switch";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { Add01Icon, Briefcase01Icon, File02Icon, Folder01Icon, HugeiconsIcon, PencilEdit02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamIconFor } from "@/lib/teams/team-icons";
import { onboardingApi, suggestedTeamsQuery, useCreateTeams, useStateMutation } from "./api";
import { BackButton, HeadingChip, StepFooter, StepHeading } from "./frame";
import {
  addTeam,
  createLabel,
  dropEmptyAdded,
  MAX_TEAMS,
  renameTeam,
  rowsFromSuggestions,
  starterKind,
  starterName,
  teamsHeading,
  teamsInput,
  teamsOn,
  teamsProblems,
  toggleTeam,
  type TeamRow,
} from "./teams";
import type { OnboardingState } from "./types";

/**
 * W57, "Teams for a software company": the business type's teams, each with its folder and
 * starter files. Toggle, rename or add; Skip leaves General on its own.
 */
export function TeamsStep({ state, onRowsChange, onBack }: { state: OnboardingState; onRowsChange: (rows: TeamRow[] | null) => void; onBack: (() => void) | null }) {
  const suggested = useQuery(suggestedTeamsQuery(state.workspaceId));
  const [rows, setRows] = useState<TeamRow[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const create = useCreateTeams(state.workspaceId);
  const skip = useStateMutation(() => onboardingApi.setStep(state.workspaceId, "teams", "skipped"));

  if (rows === null && suggested.data) setRows(rowsFromSuggestions(suggested.data.suggested));
  useEffect(() => onRowsChange(rows), [rows, onRowsChange]);

  const problems = rows ? teamsProblems(rows) : {};
  const count = rows ? teamsOn(rows).length : 0;
  const error = create.error ?? skip.error;

  function submit() {
    if (!rows) return;
    const cleaned = dropEmptyAdded(rows);
    setRows(cleaned);
    setEditing(null);
    if (Object.keys(teamsProblems(cleaned)).length > 0) {
      setShowProblems(true);
      return;
    }
    create.mutate(teamsInput(cleaned));
  }

  return (
    <>
      <StepHeading
        title={teamsHeading(suggested.data?.businessType ?? state.company.businessType)}
        subtitle="Each teamspace gets a folder and its own agents. Toggle, rename or add."
        chip={<HeadingChip icon={Briefcase01Icon}>From business type</HeadingChip>}
      />

      <div className="flex flex-col overflow-hidden rounded-xl border border-border" role="table" aria-label="Teams">
        <div role="row" className="flex h-7.5 shrink-0 items-center gap-3 border-b border-border bg-sidebar px-3.5 text-xs text-muted-foreground">
          <span className="w-8 shrink-0" />
          <span role="columnheader" className="w-46.5 shrink-0">
            Team
          </span>
          <span role="columnheader" className="flex-1 max-sm:hidden">
            Folder and starter files
          </span>
        </div>
        {!rows ? (
          <div aria-busy="true" className="flex flex-col">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="flex h-11 items-center gap-3 border-b border-border px-3.5">
                <span className="h-[18px] w-8 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
                <span className="h-4 w-40 animate-pulse rounded bg-muted motion-reduce:animate-none" />
              </div>
            ))}
          </div>
        ) : (
          rows.map((row) => (
            <TeamRowView
              key={row.key}
              row={row}
              editing={editing === row.key}
              problem={showProblems || editing === row.key ? problems[row.key] : undefined}
              onToggle={(on) => setRows(toggleTeam(rows, row.key, on))}
              onRename={(name) => setRows(renameTeam(rows, row.key, name))}
              onEdit={() => setEditing(row.key)}
              onDone={() => {
                setEditing(null);
                setRows(dropEmptyAdded(rows));
              }}
            />
          ))
        )}
        <button
          type="button"
          disabled={!rows || count >= MAX_TEAMS}
          onClick={() => {
            if (!rows) return;
            const added = addTeam(rows);
            setRows(added.rows);
            setEditing(added.key);
          }}
          className="flex h-11 shrink-0 items-center gap-3 pr-2.5 pl-3.5 text-left outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-50"
        >
          <span className="flex w-8 shrink-0 justify-center text-link">
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} aria-hidden className="size-3.5" />
          </span>
          <span className="text-sm font-medium text-link">Add a teamspace</span>
          <span className="flex-1" />
          <span className="text-xs text-muted-foreground max-sm:hidden">Finance, Ops, Legal…</span>
        </button>
      </div>

      {error ? <p className="text-xs text-destructive">{error.message}</p> : null}

      <StepFooter
        icon={Folder01Icon}
        note={
          <>
            Change later in <span className="font-medium text-link">Settings / Teamspaces</span>
          </>
        }
      >
        {onBack ? <BackButton onClick={onBack} disabled={create.isPending || skip.isPending} /> : null}
        <Button variant="ghost" size="lg" shortcut="escape" disabled={create.isPending} loading={skip.isPending} onClick={() => skip.mutate(undefined)}>
          Skip
        </Button>
        <Button size="lg" shortcut="mod+enter" disabled={!rows || count === 0 || skip.isPending} loading={create.isPending} onClick={submit}>
          {rows ? createLabel(rows) : "Create teamspaces"}
        </Button>
      </StepFooter>
    </>
  );
}

function TeamRowView({
  row,
  editing,
  problem,
  onToggle,
  onRename,
  onEdit,
  onDone,
}: {
  row: TeamRow;
  editing: boolean;
  problem: string | undefined;
  onToggle: (on: boolean) => void;
  onRename: (name: string) => void;
  onEdit: () => void;
  onDone: () => void;
}) {
  return (
    <div role="row" className={cn("flex min-h-11 shrink-0 items-center gap-3 border-b border-border py-1.5 pr-2.5 pl-3.5", editing && "bg-sidebar")}>
      <Switch checked={row.on} onCheckedChange={onToggle} aria-label={row.on ? `Don't create ${row.name || "this team"}` : `Create ${row.name || "this team"}`} />
      <div role="cell" className="flex w-46.5 shrink-0 items-center gap-2.5">
        {row.on ? (
          <TeamSquare color={row.color} icon={teamIconFor({ icon: row.icon })} size={20} label={row.name} />
        ) : (
          <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] border border-border bg-muted text-muted-foreground">
            <TeamSquareGlyph icon={row.icon} />
          </span>
        )}
        {editing ? (
          <div className="flex min-w-0 flex-1 flex-col">
            <input
              autoFocus
              aria-label="Team name"
              value={row.name}
              placeholder="Team name"
              maxLength={64}
              aria-invalid={problem ? true : undefined}
              onChange={(event) => onRename(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  onDone();
                }
              }}
              onBlur={onDone}
              className={cn(
                "h-7 min-w-0 rounded-md border bg-background px-2 text-sm font-medium outline-none focus-visible:border-border-focus",
                problem ? "border-destructive" : "border-input",
              )}
            />
          </div>
        ) : (
          <span className={cn("truncate text-sm", row.on ? "font-medium" : "text-muted-foreground")}>{row.name}</span>
        )}
      </div>
      <div role="cell" className="flex min-w-0 flex-1 flex-wrap items-center gap-1.25 max-sm:hidden">
        {problem ? (
          <span className="text-xs text-destructive">{problem}</span>
        ) : !row.on && row.note ? (
          <span className="text-xs text-muted-foreground">{row.note}</span>
        ) : row.on ? (
          row.starters.map((starter) => (
            <span key={starter} className="flex h-5.5 items-center gap-1 rounded-sm bg-muted px-1.75 text-xs">
              <HugeiconsIcon icon={starterKind(starter) === "folder" ? Folder01Icon : File02Icon} strokeWidth={2} aria-hidden className="size-3 text-muted-foreground" />
              {starterName(starter)}
            </span>
          ))
        ) : null}
      </div>
      {editing ? (
        <Kbd variant="quiet" size="sm" aria-hidden>
          ↵
        </Kbd>
      ) : row.on ? (
        <Button variant="ghost" size="icon-sm" aria-label={`Rename ${row.name}`} onClick={onEdit}>
          <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.75} />
        </Button>
      ) : (
        <span className="size-6 shrink-0" />
      )}
    </div>
  );
}

function TeamSquareGlyph({ icon }: { icon: string }) {
  return <HugeiconsIcon icon={teamIconFor({ icon })} strokeWidth={2} aria-hidden className="size-3" />;
}
