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
import { toast } from "@otterflo/ui/components/sonner";
import { isApiError } from "@/lib/http/errors";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { IconPicker, useSetTeamIcon } from "@/features/icons";
import { TeamInstructionsLine } from "@/features/instructions/team-instructions";
import { TeamMemoryLine } from "@/features/memory/team-memory-line";
import { useCreateTeam, useUpdateTeam, type SettingsTeam } from "./api";
import { nextTeamColor, normalizeTeamKey, suggestTeamKey, teamKeyProblem, teamNameProblem } from "./team-form";

export type TeamDialogState = { mode: "create" } | { mode: "edit"; team: SettingsTeam; focus: "name" | "icon" | "key" };

type Errors = Partial<Record<"name" | "key" | "form", string>>;

/**
 * Create a team, or rename one and change its icon and its key (W10). A key another team holds comes back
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
  const setTeamIcon = useSetTeamIcon();
  const [name, setName] = useState(editing?.name ?? "");
  const [icon, setIcon] = useState<string | null>(editing?.customIcon ?? null);
  const [picking, setPicking] = useState(state.mode === "edit" && state.focus === "icon");
  const [key, setKey] = useState(editing?.key ?? "");
  const [errors, setErrors] = useState<Errors>({});
  const keyInput = useRef<HTMLInputElement>(null);
  const iconButton = useRef<HTMLButtonElement>(null);
  const color = nextTeamColor(teams);
  const busy = create.isPending || update.isPending || setTeamIcon.isPending;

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
          ...(typedKey !== editing.key ? { key: typedKey } : {}),
        };
        if (Object.keys(changes).length > 0) {
          await update.mutateAsync({ teamId: editing.id, ...changes });
        }
        const newIcon = icon !== (editing.customIcon ?? null);
        if (newIcon) await setTeamIcon.mutateAsync({ teamId: editing.id, icon });
        if (newIcon || Object.keys(changes).length > 0) toast.success(`Saved ${trimmed}`);
        onClose();
      } else {
        const team = await create.mutateAsync({ name: trimmed, color, ...(typedKey ? { key: typedKey } : {}) });
        // The team folder is there either way; its icon can be picked again. The hook says what went wrong.
        if (icon) await setTeamIcon.mutateAsync({ teamId: team.id, icon }).catch(() => undefined);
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
      initialFocus={state.mode === "edit" ? { name: undefined, icon: iconButton, key: keyInput }[state.focus] : undefined}
    >
      <DialogHeader>
        <DialogTitle>{editing ? `Edit ${editing.name}` : "New team folder"}</DialogTitle>
        <DialogDescription>
          {editing ? "Renaming the team folder renames it in Files too." : "A team folder is shared with its members."}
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
          <div className="flex items-center gap-2">
            <IconPicker
              folder
              value={icon}
              onPick={setIcon}
              open={picking}
              onOpenChange={setPicking}
              trigger={
                <button ref={iconButton} type="button" aria-label="Change icon" className="shrink-0 rounded-md outline-none hover:opacity-90 focus-visible:bg-accent">
                  <TeamFolderSquare team={{ ...(editing ?? { color }), customIcon: icon }} size={28} />
                </button>
              }
            />
            <Input
              id="team-name"
              autoFocus={state.mode === "create" || state.focus === "name"}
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
          </div>
          <FieldError>{errors.name}</FieldError>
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
            className="w-32"
          />
        </Field>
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
          {editing ? "Save" : "Create team folder"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
