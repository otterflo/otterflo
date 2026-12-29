import { useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@otterflo/ui/components/dialog";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import type { Team } from "@/lib/api/types";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useChangeAudiences, type Audience } from "./api";
import { queryErrorText } from "./errors";
import { audienceProblem } from "./rules";

export type AudienceDialogState = { mode: "add" } | { mode: "edit"; audience: Audience };

/**
 * Adds an audience, or renames one and changes its team folders. A new one goes last, the least open, and
 * starts with what everyone else sees.
 */
export function AudienceDialog({
  state,
  sourceId,
  audiences,
  teams,
  onClose,
}: {
  state: AudienceDialogState | null;
  sourceId: string;
  audiences: readonly Audience[];
  teams: readonly Team[];
  onClose: () => void;
}) {
  const shown = useRef<AudienceDialogState | null>(null);
  if (state) shown.current = state;
  const current = state ?? shown.current;
  // Each opening starts a fresh form: the dialog stays mounted while it closes.
  const [opened, setOpened] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  if ((state !== null) !== isOpen) {
    setIsOpen(state !== null);
    if (state) setOpened((n) => n + 1);
  }
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      {current ? (
        <AudienceForm
          key={`${current.mode === "edit" ? current.audience.id : "add"}:${opened}`}
          state={current}
          sourceId={sourceId}
          audiences={audiences}
          teams={teams}
          onClose={onClose}
        />
      ) : null}
    </Dialog>
  );
}

function AudienceForm({
  state,
  sourceId,
  audiences,
  teams,
  onClose,
}: {
  state: AudienceDialogState;
  sourceId: string;
  audiences: readonly Audience[];
  teams: readonly Team[];
  onClose: () => void;
}) {
  const editing = state.mode === "edit" ? state.audience : null;
  const save = useChangeAudiences(sourceId);
  const [name, setName] = useState(editing?.name ?? "");
  const [teamIds, setTeamIds] = useState<string[]>(editing?.teamIds ?? []);
  const [error, setError] = useState<string | null>(null);
  /** What is wrong with it beside the others in the list, as it is on screen or as it was just read. */
  const problemIn = (list: readonly Audience[]) => audienceProblem(name, teamIds, list.filter((audience) => audience.id !== editing?.id));

  async function submit() {
    const problem = problemIn(audiences);
    if (problem) {
      setError(problem);
      return;
    }
    const next = { name: name.trim(), teamIds };
    try {
      await save.mutateAsync((list) => {
        const late = problemIn(list);
        if (late) throw new Error(late);
        if (!editing) return [...list, { ...next, dbRole: null }];
        if (!list.some((audience) => audience.id === editing.id)) throw new Error("Someone removed this audience. Add it again to have it back.");
        return list.map((audience) => (audience.id === editing.id ? { ...audience, ...next } : audience));
      });
      toast.success(editing ? `Saved ${next.name}` : `Added ${next.name}`);
      onClose();
    } catch (caught) {
      setError(queryErrorText(caught));
    }
  }

  return (
    <DialogContent className="sm:max-w-[440px]">
      <DialogHeader>
        <DialogTitle>{editing ? `Edit ${editing.name}` : "Add audience"}</DialogTitle>
        <DialogDescription>
          People in these team folders get this view, unless one higher in the list has a team folder of theirs too.
        </DialogDescription>
      </DialogHeader>
      <form
        id="audience-form"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field>
          <FieldLabel htmlFor="audience-name">Name</FieldLabel>
          <Input
            id="audience-name"
            autoFocus
            autoComplete="off"
            maxLength={60}
            placeholder="Go-to-market"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
          />
        </Field>
        <Field>
          <FieldLabel id="audience-teams">Team Folders</FieldLabel>
          <div role="group" aria-labelledby="audience-teams" className="flex max-h-56 flex-col overflow-y-auto rounded-lg border border-input">
            {teams.map((team) => {
              const checked = teamIds.includes(team.id);
              return (
                <label key={team.id} className="flex h-9 shrink-0 cursor-default items-center gap-2.5 border-b border-line-subtle px-3 last:border-b-0 hover:bg-accent has-[:focus-visible]:bg-accent pointer-coarse:h-11">
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(next) => {
                      setTeamIds((previous) => (next ? [...previous, team.id] : previous.filter((id) => id !== team.id)));
                      setError(null);
                    }}
                  />
                  <TeamFolderSquare team={team} size={16} />
                  <span className="min-w-0 flex-1 truncate text-sm">{team.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {team.isGeneral ? "Everyone" : `${team.memberCount} ${team.memberCount === 1 ? "person" : "people"}`}
                  </span>
                </label>
              );
            })}
          </div>
        </Field>
        {error ? <FieldError>{error}</FieldError> : null}
      </form>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" form="audience-form" shortcut="mod+enter" loading={save.isPending}>
          {editing ? "Save" : "Add audience"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
