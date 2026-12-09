import { useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@otterflo/ui/components/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { toast } from "@otterflo/ui/components/sonner";
import { TEAM_COLORS, teamGradient, type TeamColor } from "@otterflo/ui/lib/team-colors";
import { cn } from "@otterflo/ui/lib/utils";
import { isApiError } from "@/lib/http/errors";
import { TeamInstructionsLine } from "@/features/instructions/team-instructions";
import { TeamMemoryLine } from "@/features/memory/team-memory-line";
import { useCreateTeam, useUpdateTeam, type SettingsTeam } from "./api";
import { normalizeTeamKey, suggestTeamKey, teamKeyProblem, teamNameProblem } from "./team-form";

export type TeamDialogState = { mode: "create" } | { mode: "edit"; team: SettingsTeam; focus: "name" | "key" };

type Errors = Partial<Record<"name" | "key" | "form", string>>;

/**
 * Create a team, or rename, recolor and re-key one (W10). A key another team holds comes back
 * as 409, shown under the key.
 */
export function TeamDialog({
  state,
  workspaceId,
  teams,
  onClose,
  onCreated,
}: {
  state: TeamDialogState | null;
  workspaceId: string;
  teams: readonly SettingsTeam[];
  onClose: () => void;
  onCreated: (team: SettingsTeam) => void;
}) {
  // Keep the last state on screen while the dialog closes.
  const shown = useRef<TeamDialogState | null>(null);
  if (state) shown.current = state;
  const current = state ?? shown.current;
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      {current ? (
        <TeamDialogContent
          key={current.mode === "edit" ? `${current.team.id}:${current.focus}` : "create"}
          state={current}
          workspaceId={workspaceId}
          teams={teams}
          onClose={onClose}
          onCreated={onCreated}
        />
      ) : null}
    </Dialog>
  );
}

function TeamDialogContent({
  state,
  workspaceId,
  teams,
  onClose,
  onCreated,
}: {
  state: TeamDialogState;
  workspaceId: string;
  teams: readonly SettingsTeam[];
  onClose: () => void;
  onCreated: (team: SettingsTeam) => void;
}) {
  const editing = state.mode === "edit" ? state.team : null;
  const create = useCreateTeam(workspaceId);
  const update = useUpdateTeam(workspaceId);
  const [name, setName] = useState(editing?.name ?? "");
  const [color, setColor] = useState<TeamColor>(editing?.color ?? "indigo");
  const [key, setKey] = useState(editing?.key ?? "");
  const [errors, setErrors] = useState<Errors>({});
  const keyInput = useRef<HTMLInputElement>(null);
  const busy = create.isPending || update.isPending;

  const takenKeys = teams.filter((team) => team.id !== editing?.id).map((team) => team.key);
  const suggestion = editing ? "" : suggestTeamKey(name, takenKeys);
  const example = normalizeTeamKey(key) || suggestion || "MKT";

  async function submit() {
    const trimmed = name.trim();
    const typedKey = normalizeTeamKey(key);
    const problems: Errors = {
      name: teamNameProblem(trimmed) ?? undefined,
      key: typedKey || editing ? (teamKeyProblem(typedKey) ?? undefined) : undefined,
    };
    if (problems.name || problems.key) {
      setErrors(problems);
      return;
    }
    setErrors({});
    try {
      if (editing) {
        const changes = {
          ...(trimmed !== editing.name ? { name: trimmed } : {}),
          ...(color !== editing.color ? { color } : {}),
          ...(typedKey !== editing.key ? { key: typedKey } : {}),
        };
        if (Object.keys(changes).length > 0) {
          await update.mutateAsync({ teamId: editing.id, ...changes });
          toast.success(`Saved ${trimmed}`);
        }
        onClose();
      } else {
        const team = await create.mutateAsync({ name: trimmed, color, ...(typedKey ? { key: typedKey } : {}) });
        toast.success(`Created ${team.name}`);
        onCreated(team);
        onClose();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Something went wrong. Try again.";
      if (isApiError(error, "conflict")) setErrors(/\bkey\b/i.test(message) ? { key: message } : { name: message });
      else if (isApiError(error, "invalid")) setErrors(/\bkey\b/i.test(message) ? { key: message } : { name: message });
      else setErrors({ form: message });
    }
  }

  return (
    <DialogContent
      className="sm:max-w-[480px]"
      initialFocus={state.mode === "edit" && state.focus === "key" ? keyInput : undefined}
    >
      <DialogHeader>
        <DialogTitle>{editing ? `Edit ${editing.name}` : "New teamspace"}</DialogTitle>
        <DialogDescription>
          {editing ? "Renaming the teamspace renames its folder too." : "A teamspace gets its own folder, shared with its members."}
        </DialogDescription>
      </DialogHeader>
      <form
        id="team-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-4"
      >
        <Field data-invalid={errors.name ? true : undefined}>
          <FieldLabel htmlFor="team-name">Name</FieldLabel>
          <Input
            id="team-name"
            autoFocus={!(state.mode === "edit" && state.focus === "key")}
            autoComplete="off"
            placeholder="Marketing"
            maxLength={64}
            value={name}
            aria-invalid={errors.name ? true : undefined}
            onChange={(event) => {
              setName(event.target.value);
              if (errors.name) setErrors((previous) => ({ ...previous, name: undefined }));
            }}
          />
          <FieldError>{errors.name}</FieldError>
        </Field>

        <div className="grid grid-cols-[minmax(0,1fr)_128px] gap-4">
          <Field>
            <FieldLabel id="team-color-label">Color</FieldLabel>
            <RadioGroup
              aria-labelledby="team-color-label"
              value={color}
              onValueChange={(value) => setColor(value as TeamColor)}
              className="flex h-8 items-center gap-2"
            >
              {TEAM_COLORS.map((key) => {
                const swatch = teamGradient(key);
                return (
                  <RadioGroupItem
                    key={key}
                    value={key}
                    aria-label={swatch.label}
                    style={{ backgroundImage: swatch.gradient }}
                    className={cn(
                      "size-6 rounded-sm border-transparent transition-[filter] hover:brightness-95 focus-visible:border-transparent focus-visible:brightness-90 data-checked:border-transparent focus-visible:data-checked:border-transparent",
                      "[&_[data-slot=radio-group-indicator]>span]:size-2",
                      key === "saffron" && "[&_[data-slot=radio-group-indicator]>span]:bg-foreground",
                    )}
                  />
                );
              })}
            </RadioGroup>
          </Field>
          <Field data-invalid={errors.key ? true : undefined}>
            <FieldLabel htmlFor="team-key">Task key</FieldLabel>
            <Input
              ref={keyInput}
              id="team-key"
              autoComplete="off"
              spellCheck={false}
              maxLength={5}
              placeholder={suggestion || "MKT"}
              value={key}
              aria-invalid={errors.key ? true : undefined}
              onChange={(event) => {
                setKey(event.target.value.toUpperCase().replace(/[^A-Z]/g, ""));
                if (errors.key) setErrors((previous) => ({ ...previous, key: undefined }));
              }}
            />
          </Field>
        </div>
        {errors.key ? (
          <FieldError>{errors.key}</FieldError>
        ) : (
          <FieldDescription className="-mt-2">
            {editing ? `Task IDs look like ${example}-12. Existing tasks keep theirs.` : `Task IDs look like ${example}-12.`}
          </FieldDescription>
        )}
        {errors.form ? <FieldError>{errors.form}</FieldError> : null}
        {editing ? <TeamInstructionsLine workspaceId={workspaceId} team={editing} /> : null}
        {editing ? <TeamMemoryLine workspaceId={workspaceId} team={editing} /> : null}
      </form>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" form="team-form" shortcut="mod+enter" loading={busy}>
          {editing ? "Save" : "Create teamspace"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
