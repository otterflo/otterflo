import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, useSyncExternalStore } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { TEAM_COLORS } from "@otterflo/ui/lib/team-colors";
import { membersQuery, teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { IconPicker, useSetTeamIcon } from "@/features/icons";
import { useCreateTeam, useTeamMembers } from "@/features/settings/api";
import { PersonAvatar } from "@/features/settings/settings-page";
import { teamNameProblem } from "@/features/settings/team-form";

/*
 * The side panel's "New team folder" (Team Folders ··· › New team folder): a teamspace made in place,
 * with its name, an icon and who's in it. Its color is the next one no teamspace uses yet and its
 * task key the API's suggestion; both change later in Settings › Teamspaces. The person making it
 * is in it. Owners and admins only, as in Settings.
 */
let shown = false;
const listeners = new Set<() => void>();
const setShown = (next: boolean) => {
  shown = next;
  for (const listener of listeners) listener();
};

/** Opens the dialog (the Team Folders section's "New team folder"). */
export function openNewTeamspace(): void {
  setShown(true);
}

/** The dialog, where the side panel is; `openNewTeamspace` shows it. */
export function NewTeamspaceHost() {
  const open = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => shown,
  );
  return <NewTeamspaceDialog open={open} onOpenChange={setShown} />;
}

export function NewTeamspaceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? <NewTeamspaceForm onDone={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

function NewTeamspaceForm({ onDone }: { onDone: () => void }) {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const members = useQuery(membersQuery(workspace.id));
  const teams = useQuery(teamsQuery(workspace.id));
  const create = useCreateTeam(workspace.id);
  const setIcon = useSetTeamIcon();
  const people = useTeamMembers(workspace.id);
  const [name, setName] = useState("");
  const [icon, setIconValue] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const busy = create.isPending || setIcon.isPending || people.isPending;

  const used = new Set((teams.data ?? []).map((team) => team.color));
  const color = TEAM_COLORS.find((each) => !used.has(each)) ?? TEAM_COLORS[(teams.data?.length ?? 0) % TEAM_COLORS.length]!;
  const others = (members.data ?? []).filter((member) => member.userId !== me.user.id);

  async function submit() {
    const trimmed = name.trim();
    const problem = teamNameProblem(trimmed);
    if (problem) return setError(problem);
    setError(null);
    try {
      const team = await create.mutateAsync({ name: trimmed, color });
      if (icon) await setIcon.mutateAsync({ teamId: team.id, icon }).catch(() => toast.error("Couldn't set its icon. Change it on its page."));
      if (picked.size) await people.mutateAsync({ teamId: team.id, add: [...picked] }).catch(() => toast.error("Couldn't add everyone. Add them in Settings › Team Folders."));
      toast.success(`Created ${team.name}`);
      onDone();
      void navigate(at.teamspace({ id: team.id, name: team.name }));
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "Something went wrong. Try again.";
      setError(isApiError(failure, "conflict") || isApiError(failure, "invalid") ? message : "Couldn't create the team folder. Try again.");
    }
  }

  return (
    <DialogContent className="sm:max-w-[440px]">
      <DialogHeader>
        <DialogTitle>New team folder</DialogTitle>
        <DialogDescription>Choose who can work in this folder.</DialogDescription>
      </DialogHeader>
      <form
        id="new-teamspace-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-4"
      >
        <Field data-invalid={error ? true : undefined}>
          <FieldLabel htmlFor="new-teamspace-name">Name</FieldLabel>
          <div className="flex items-center gap-2">
            <IconPicker
              folder
              value={icon}
              onPick={setIconValue}
              trigger={
                <button type="button" aria-label={icon ? "Change icon" : "Add icon"} className="shrink-0 rounded-[8px] outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring">
                  <TeamFolderSquare team={{ name: name.trim() || "?", color, customIcon: icon }} size={28} />
                </button>
              }
            />
            <Input
              id="new-teamspace-name"
              autoFocus
              autoComplete="off"
              placeholder="Marketing"
              maxLength={64}
              value={name}
              aria-invalid={error ? true : undefined}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError(null);
              }}
            />
          </div>
          <FieldError>{error}</FieldError>
        </Field>
        <Field>
          <FieldLabel id="new-teamspace-people">People</FieldLabel>
          <div role="group" aria-labelledby="new-teamspace-people" className="flex max-h-56 flex-col gap-0.5 overflow-y-auto rounded-lg border border-border p-1">
            <div className="flex h-8 items-center gap-2 px-2 text-sm text-muted-foreground">
              <PersonAvatar name={me.user.name || me.user.email} image={me.user.image ?? null} size={20} />
              <span className="min-w-0 flex-1 truncate">{me.user.name || me.user.email} (you)</span>
            </div>
            {others.map((member) => {
              const id = `new-teamspace-${member.userId}`;
              return (
                <label key={member.userId} htmlFor={id} className="flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-accent">
                  <PersonAvatar name={member.name || member.email} image={member.image} size={20} />
                  <span className="min-w-0 flex-1 truncate">{member.name || member.email}</span>
                  <Checkbox
                    id={id}
                    checked={picked.has(member.userId)}
                    onCheckedChange={(checked) =>
                      setPicked((previous) => {
                        const next = new Set(previous);
                        if (checked) next.add(member.userId);
                        else next.delete(member.userId);
                        return next;
                      })
                    }
                  />
                </label>
              );
            })}
          </div>
        </Field>
      </form>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" form="new-teamspace-form" shortcut="mod+enter" loading={busy}>
          Create team folder
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
