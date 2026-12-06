import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Input } from "@otterflo/ui/components/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { GitMergeIcon, HugeiconsIcon, LockKeyIcon, PauseCircleIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { teamIconFor } from "@/lib/teams/team-icons";
import { useTaskTeams } from "@/features/tasks/task-bits";
import { combinableQuery, errorText, useCombineRoutines } from "./api";
import { copyGroupLine, homeFolderFor } from "./lanes";
import type { CopyGroup } from "./types";

/*
 * "Combine into one routine with lanes" (W141b's "3 client reports became one, for each client";
 * contracts/routines.md, "Combining copies"): the list offers it for each group of the person's
 * routines that differ only by their folder. The dialog names the routine, where it lives (who
 * sees it), and the lanes it makes; the copies are paused, never deleted.
 */

/** The offers above the list, for the groups with a copy among `routineIds` (all of them when null). */
export function CombineOffers({ routineIds }: { routineIds: ReadonlySet<string> | null }) {
  const { workspace } = useActiveWorkspace();
  const groups = useQuery(combinableQuery(workspace.id));
  const [open, setOpen] = useState<CopyGroup | null>(null);
  const shown = (groups.data ?? []).filter((group) => !routineIds || group.routineIds.some((id) => routineIds.has(id)));
  if (!shown.length) return null;
  return (
    <div className="flex flex-col border-b border-border">
      {shown.map((group) => (
        <div key={group.routineIds.join(",")} className="flex h-10 items-center gap-3 bg-tint/40 px-4">
          <HugeiconsIcon icon={GitMergeIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-tint-foreground" />
          <span className="min-w-0 truncate text-sm text-foreground">
            <span className="font-medium">{group.name}</span>
            <span className="text-muted-foreground">
              {" "}
              · {copyGroupLine(group)}: {group.lanes.map((lane) => lane.name).join(", ")}
            </span>
          </span>
          <span className="flex-1" />
          <Button size="sm" variant="outline" onClick={() => setOpen(group)}>
            Combine into one routine with lanes
          </Button>
        </div>
      ))}
      <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        {open ? <CombineDialog group={open} onDone={() => setOpen(null)} /> : null}
      </Dialog>
    </div>
  );
}

function CombineDialog({ group, onDone }: { group: CopyGroup; onDone: () => void }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const { teams, byId } = useTaskTeams();
  const combine = useCombineRoutines(workspace.id);
  const [name, setName] = useState(group.name);
  const [teamId, setTeamId] = useState<string | null>(() => homeFolderFor(group, teams)?.id ?? null);
  const items = Object.fromEntries(teams.map((team) => [team.id, team.name]));
  const home = teamId ? byId.get(teamId) : undefined;
  const submit = () => {
    if (!teamId || !name.trim()) return;
    combine.mutate(
      { routineIds: group.routineIds, name: name.trim(), folder: { teamId } },
      {
        onSuccess: (routine) => {
          onDone();
          toast.success(`${routine.name} has ${routine.lanes.length} lanes`, { description: `The ${group.routineIds.length} copies are paused. Nothing was deleted.` });
          void navigate(at.routine(routine));
        },
        onError: (error) => toast.error("Couldn't combine them", { description: errorText(error) }),
      },
    );
  };
  return (
    <DialogContent className="sm:max-w-[560px]">
      <DialogHeader>
        <DialogTitle>Combine into one routine with lanes</DialogTitle>
        <DialogDescription>One routine does what the copies did, with a lane for each folder. Each lane's run works inside its own folder only.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <span className="w-20 shrink-0 text-xs text-muted-foreground">Name</span>
          <Input aria-label="Name" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} className="min-w-0 flex-1" />
        </div>
        <div className="flex items-center gap-3">
          <span className="w-20 shrink-0 text-xs text-muted-foreground">Lives in</span>
          <Select value={teamId} items={items} onValueChange={(next) => setTeamId(String(next))}>
            <SelectTrigger aria-label="Where it lives" className="w-56">
              <SelectValue placeholder="Pick a folder">
                {(key: string | null) =>
                  key ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <TeamSquare color={home?.color} icon={home ? teamIconFor(home) : undefined} size={16} />
                      <span className="truncate">{items[key]}</span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Pick a folder</span>
                  )
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="min-w-56">
              <SelectGroup>
                <SelectLabel>Team folders</SelectLabel>
                {teams.map((team) => (
                  <SelectItem key={team.id} value={team.id}>
                    <TeamSquare color={team.color} icon={teamIconFor(team)} size={16} />
                    {team.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">Who opens it sees the routine</span>
        </div>
        <div className="flex items-start gap-3">
          <span className="w-20 shrink-0 pt-1 text-xs text-muted-foreground">Lanes</span>
          <ul className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border">
            {group.lanes.map((lane) => {
              const team = byId.get(lane.folder.teamId);
              return (
                <li key={lane.routineId} className="flex h-8.5 items-center gap-2 border-b border-border px-2.5 text-sm last:border-b-0">
                  <TeamSquare color={team?.color} icon={team ? teamIconFor(team) : undefined} size={16} />
                  <span className="truncate text-foreground">{lane.name}</span>
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3" />
                    Only {lane.folder.path}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
        <p className="flex items-center gap-1.5 pl-23 text-xs text-muted-foreground">
          <HugeiconsIcon icon={PauseCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          The copies are paused, never deleted. Each firing makes a task in each lane's folder.
        </p>
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button shortcut="mod+enter" loading={combine.isPending} disabled={!teamId || !name.trim()} onClick={submit}>
          Combine
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
