import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Field, FieldDescription, FieldLabel, FieldTitle } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { GitMergeIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { combinableQuery, errorText, useCombineRoutines } from "./api";
import { FolderPicker } from "./folder-picker";
import { LIMITS } from "./form";
import { copyGroupLine, homeFolderFor } from "./lanes";
import type { CopyGroup } from "./types";

/*
 * Copies of one routine that differ only by their folder can be one, with a lane for each folder
 * (contracts/routines.md, "Combining copies"). The list says so in a line of its own; the window names
 * the routine, says where it lives and shows its lanes. The copies are paused, never deleted.
 */

/** A line above the list for each group of copies among `routineIds`. */
export function CombineOffers({ routineIds }: { routineIds: ReadonlySet<string> }) {
  const { workspace } = useActiveWorkspace();
  const groups = useQuery(combinableQuery(workspace.id));
  const [open, setOpen] = useState<CopyGroup | null>(null);
  const shown = (groups.data ?? []).filter((group) => group.routineIds.some((id) => routineIds.has(id)));
  if (!shown.length) return null;
  return (
    <>
      <ul aria-label="Copies that can be one routine" className="flex flex-col pt-2">
        {shown.map((group) => (
          <li key={group.routineIds.join(",")} className="flex min-h-9 min-w-0 items-center gap-2 py-1 text-sm text-muted-foreground">
            <HugeiconsIcon icon={GitMergeIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0" />
            <span dir="auto" className="line-clamp-2 min-w-0" title={group.lanes.map((lane) => lane.name).join(", ")}>
              {copyGroupLine(group)}: <span className="text-foreground">{group.name}</span>
            </span>
            <Button variant="secondary" size="sm" className="shrink-0" onClick={() => setOpen(group)}>
              Combine
            </Button>
          </li>
        ))}
      </ul>
      <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        {open ? <CombineWindow group={open} onDone={() => setOpen(null)} /> : null}
      </Dialog>
    </>
  );
}

function CombineWindow({ group, onDone }: { group: CopyGroup; onDone: () => void }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const { teams, byId } = useTaskTeams();
  const combine = useCombineRoutines(workspace.id);
  const nameId = useId();
  const folderId = useId();
  const lanesId = useId();
  const [name, setName] = useState(group.name);
  const [teamId, setTeamId] = useState<string | null>(() => homeFolderFor(group, teams)?.id ?? null);
  const home = teamId ? byId.get(teamId) : undefined;
  const count = group.routineIds.length;
  const submit = () => {
    if (!teamId || !name.trim() || combine.isPending) return;
    combine.mutate(
      { routineIds: group.routineIds, name: name.trim(), folder: { teamId } },
      {
        onSuccess: (routine) => {
          onDone();
          toast.success(`${count} routines are one now`, { description: "The ones it was made from are kept, paused." });
          void navigate(at.routine(routine));
        },
      },
    );
  };
  return (
    <DialogContent className="sm:max-w-[480px]">
      <DialogHeader>
        <DialogTitle>Combine {count} routines into one</DialogTitle>
        <DialogDescription>It does what they did, with a lane for each folder. A lane’s run works in its own folder only.</DialogDescription>
      </DialogHeader>
      <form
        noValidate
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field>
          <FieldLabel htmlFor={nameId}>Name</FieldLabel>
          <Input id={nameId} autoFocus autoComplete="off" dir="auto" value={name} maxLength={LIMITS.name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field role="group" aria-labelledby={folderId}>
          <FieldTitle id={folderId}>Folder</FieldTitle>
          <div className="flex min-w-0">
            <FolderPicker label="Folder" chosen={teamId} choices={teams.map((team) => ({ id: team.id, name: team.name, icon: <TeamFolderSquare team={team} size={16} /> }))} onPick={setTeamId} />
          </div>
          <FieldDescription>{home?.isGeneral ? "Everyone in the workspace can open it" : home ? `Everyone in ${home.name} can open it` : "Whoever can open the folder can open the routine"}</FieldDescription>
        </Field>
        <Field role="group" aria-labelledby={lanesId}>
          <FieldTitle id={lanesId}>Lanes</FieldTitle>
          <ul aria-labelledby={lanesId} className="flex max-h-56 min-w-0 flex-col overflow-y-auto rounded-xl bg-muted px-3 py-1.5">
            {group.lanes.map((lane) => (
              <li key={lane.routineId} className="flex h-8 min-w-0 shrink-0 items-center gap-2 text-sm text-foreground">
                <TeamFolderSquare team={byId.get(lane.folder.teamId)} size={16} />
                <span dir="auto" className="min-w-0 truncate">
                  {lane.name}
                </span>
              </li>
            ))}
          </ul>
        </Field>
        {combine.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorText(combine.error)}
          </p>
        ) : null}
      </form>
      <DialogFooter>
        <span className="mr-auto min-w-0 text-xs text-muted-foreground">The {count} are kept, paused</span>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button shortcut="mod+enter" loading={combine.isPending} disabled={!teamId || !name.trim()} onClick={submit}>
          Combine
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
