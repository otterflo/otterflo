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
import { usePutAudiences, type Audience } from "./api";
import { audienceProblem, audiencesInput } from "./rules";

export type AudienceDialogState = { mode: "add" } | { mode: "edit"; audience: Audience };

/**
 * Add an audience, or rename one and change its teams (W38, "Add audience"). The list is saved
 * as a whole. A new audience goes last, the least open, and starts with Everyone else's levels.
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
  const put = usePutAudiences(sourceId);
  const [name, setName] = useState(editing?.name ?? "");
  const [teamIds, setTeamIds] = useState<string[]>(editing?.teamIds ?? []);
  const [error, setError] = useState<string | null>(null);
  const others = audiences.filter((audience) => audience.id !== editing?.id);

  async function submit() {
    const problem = audienceProblem(name, teamIds, editing ? others : audiences);
    if (problem) {
      setError(problem);
      return;
    }
    const next = editing
      ? audiences.map((audience) => (audience.id === editing.id ? { ...audience, name: name.trim(), teamIds } : audience))
      : [...audiences, { name: name.trim(), teamIds, dbRole: null }];
    try {
      await put.mutateAsync(audiencesInput(next));
      toast.success(editing ? `Saved ${name.trim()}` : `Added ${name.trim()}`);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't save. Try again.");
    }
  }

  return (
    <DialogContent className="sm:max-w-[440px]">
      <DialogHeader>
        <DialogTitle>{editing ? `Edit ${editing.name}` : "Add audience"}</DialogTitle>
        <DialogDescription>
          People in these teams get this audience's view, unless an audience higher in the list has one of their teams.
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
          <div role="group" aria-labelledby="audience-teams" className="flex max-h-56 flex-col overflow-y-auto rounded-md border border-border">
            {teams.map((team) => {
              const checked = teamIds.includes(team.id);
              return (
                <label key={team.id} className="flex h-8 shrink-0 cursor-default items-center gap-2.5 border-b border-border px-2.5 last:border-b-0 hover:bg-accent has-[:focus-visible]:bg-accent">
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
        <Button type="submit" form="audience-form" shortcut="mod+enter" loading={put.isPending}>
          {editing ? "Save" : "Add audience"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
