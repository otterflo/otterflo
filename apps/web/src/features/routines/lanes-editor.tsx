import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Add01Icon, ArrowDown01Icon, ArrowRight01Icon, Cancel01Icon, Clock01Icon, HugeiconsIcon, InboxIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { membersQuery } from "@/lib/api/queries";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { teamIconFor } from "@/lib/teams/team-icons";
import type { TaskTeam } from "@/features/tasks/task-bits";
import type { DraftProblem } from "./form";
import { LANE_LIMITS, newLane, newLaneInput, WEEKDAY_NAMES, WEEKDAYS, type KeeperDraft, type LaneDraft } from "./lanes";
import { TimeZonePicker } from "./trigger-editors";
import type { Weekday } from "./types";

/*
 * The form's lanes and keeper (W141b; contracts/routines.md, "Lanes" and "Keeper"): a row per lane
 * with its name and team folder, and behind "Inputs and keeper" what its run gets after the
 * instruction and its own keeper; then who keeps what each firing makes, by when, and the backup.
 */

const NOBODY = "__nobody__";
const ROUTINE_KEEPER = "__routine__";
const ANY_DAY = "__any__";

/** The lanes: one run each per firing, each kept to its own team folder. */
export function LanesEditor({
  lanes,
  teams,
  problems,
  onChange,
}: {
  lanes: readonly LaneDraft[];
  teams: readonly TaskTeam[];
  problems: readonly DraftProblem[];
  onChange: (lanes: LaneDraft[]) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const used = new Set(lanes.map((lane) => lane.teamId).filter(Boolean));
  const free = teams.filter((team) => !used.has(team.id));
  const set = (key: string, patch: Partial<LaneDraft>) => onChange(lanes.map((lane) => (lane.key === key ? { ...lane, ...patch } : lane)));
  const add = () => {
    const lane = newLane(free.find((team) => !team.isGeneral) ?? free[0]);
    onChange([...lanes, lane]);
  };
  return (
    <div className="flex flex-col gap-2">
      {lanes.length ? (
        <div className="overflow-hidden rounded-lg border border-border">
          {lanes.map((lane) => (
            <LaneRow
              key={lane.key}
              lane={lane}
              teams={teams}
              used={used}
              open={open === lane.key}
              problem={problems.find((problem) => problem.laneKey === lane.key)?.message}
              onToggle={() => setOpen((current) => (current === lane.key ? null : lane.key))}
              onChange={(patch) => set(lane.key, patch)}
              onRemove={() => onChange(lanes.filter((item) => item.key !== lane.key))}
            />
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">One routine for several folders, such as a report for each client. Each lane's run works inside its own folder only.</p>
      )}
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" className="border-dashed" disabled={lanes.length >= LANE_LIMITS.lanes || !free.length} onClick={add}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
          Add a lane
        </Button>
        {lanes.length ? (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3" />
            Each lane's run reads and writes its own folder only
          </span>
        ) : null}
      </div>
    </div>
  );
}

function LaneRow({
  lane,
  teams,
  used,
  open,
  problem,
  onToggle,
  onChange,
  onRemove,
}: {
  lane: LaneDraft;
  teams: readonly TaskTeam[];
  used: ReadonlySet<string | null>;
  open: boolean;
  problem?: string;
  onToggle: () => void;
  onChange: (patch: Partial<LaneDraft>) => void;
  onRemove: () => void;
}) {
  const team = teams.find((entry) => entry.id === lane.teamId);
  const items = Object.fromEntries(teams.map((entry) => [entry.id, entry.name]));
  const extras = lane.inputs.filter((input) => input.name.trim()).length + (lane.keeperId ? 1 : 0);
  return (
    <div className="border-b border-border last:border-b-0">
      <div className="flex min-h-10 items-center gap-2 px-2.5 py-1.5">
        <TeamSquare color={team?.color} icon={team ? teamIconFor(team) : undefined} size={16} />
        <Input
          aria-label="Lane name"
          value={lane.name}
          maxLength={LANE_LIMITS.name}
          placeholder="Lane name, such as Fernway"
          onChange={(event) => onChange({ name: event.target.value })}
          aria-invalid={Boolean(problem)}
          className="h-7 w-44 min-w-0"
        />
        <Select
          value={lane.teamId}
          items={items}
          onValueChange={(next) => {
            const picked = teams.find((entry) => entry.id === String(next));
            // A lane named after its folder follows a new folder's name.
            const named = !lane.name.trim() || lane.name === team?.name;
            onChange({ teamId: String(next), ...(picked && named ? { name: picked.name } : {}) });
          }}
        >
          <SelectTrigger aria-label="Lane folder" aria-invalid={Boolean(problem) && !lane.teamId} className="h-7 w-48 min-w-0">
            <SelectValue placeholder="Pick its folder">
              {(key: string | null) => (key ? <span className="truncate">Only /{items[key]}</span> : <span className="text-muted-foreground">Pick its folder</span>)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent className="min-w-56">
            <SelectGroup>
              <SelectLabel>Team folders</SelectLabel>
              {teams.map((entry) => (
                <SelectItem key={entry.id} value={entry.id} disabled={entry.id !== lane.teamId && used.has(entry.id)}>
                  <TeamSquare color={entry.color} icon={teamIconFor(entry)} size={16} />
                  {entry.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <span className="flex-1" />
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent"
        >
          <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
          Inputs and keeper{extras ? <span className="text-foreground tabular-nums">· {extras}</span> : null}
        </button>
        <button
          type="button"
          aria-label={`Remove ${lane.name || "this lane"}`}
          onClick={onRemove}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent"
        >
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3.5" />
        </button>
      </div>
      {problem ? <p className="px-8.5 pb-1.5 text-xs text-destructive">{problem}</p> : null}
      {open ? <LaneDetails lane={lane} folder={team?.name ?? null} onChange={onChange} /> : null}
    </div>
  );
}

/** What a lane's run gets after the instruction ("Project: Spring launch"), and its own keeper. */
function LaneDetails({ lane, folder, onChange }: { lane: LaneDraft; folder: string | null; onChange: (patch: Partial<LaneDraft>) => void }) {
  const setInput = (key: string, patch: { name?: string; value?: string }) => onChange({ inputs: lane.inputs.map((input) => (input.key === key ? { ...input, ...patch } : input)) });
  return (
    <div className="flex flex-col gap-2 border-t border-border bg-muted/40 px-8.5 py-2.5">
      <div className="flex items-center gap-3">
        <span className="w-16 shrink-0 text-xs text-muted-foreground">Keeper</span>
        <PersonSelect
          label={`Who keeps ${lane.name || "this lane"}`}
          value={lane.keeperId}
          empty={{ value: ROUTINE_KEEPER, label: "The routine's keeper" }}
          onChange={(keeperId) => onChange({ keeperId })}
        />
        <span className="text-xs text-muted-foreground">{folder ? `Someone who opens /${folder}, a client too` : null}</span>
      </div>
      {lane.inputs.map((input) => (
        <div key={input.key} className="flex items-start gap-3">
          <Input
            aria-label="Input name"
            value={input.name}
            maxLength={LANE_LIMITS.inputName}
            placeholder="Project"
            onChange={(event) => setInput(input.key, { name: event.target.value })}
            className="h-7 w-16 shrink-0 px-1.5 text-xs"
          />
          <Textarea
            aria-label="Input"
            value={input.value}
            maxLength={LANE_LIMITS.inputValue}
            placeholder="Spring launch"
            onChange={(event) => setInput(input.key, { value: event.target.value })}
            className="min-h-7 min-w-0 flex-1 py-1 text-xs"
            rows={1}
          />
          <button
            type="button"
            aria-label="Remove this input"
            onClick={() => onChange({ inputs: lane.inputs.filter((item) => item.key !== input.key) })}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent"
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
          </button>
        </div>
      ))}
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={lane.inputs.length >= LANE_LIMITS.inputs}
          onClick={() => onChange({ inputs: [...lane.inputs, newLaneInput()] })}
        >
          <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
          Add an input
        </Button>
        <span className="text-xs text-muted-foreground">Given to this lane's run after the instruction. {"{{lane}}"} in the instruction is the lane's name.</span>
      </div>
    </div>
  );
}

/** Who keeps what each firing makes, by when, and who gets it otherwise. */
export function KeeperEditor({
  keeper,
  lanes,
  problem,
  onChange,
}: {
  keeper: KeeperDraft;
  lanes: number;
  problem?: string;
  onChange: (keeper: KeeperDraft) => void;
}) {
  const set = (patch: Partial<KeeperDraft>) => onChange({ ...keeper, ...patch });
  const dayItems: Record<string, string> = { [ANY_DAY]: "Any day", ...Object.fromEntries(WEEKDAYS.map((day) => [day, WEEKDAY_NAMES[day]])) };
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-foreground">Kept by</span>
        <PersonSelect label="Keeper" value={keeper.userId} empty={{ value: NOBODY, label: "Nobody: it comes to you" }} onChange={(userId) => set({ userId })} />
        {keeper.userId ? (
          <>
            <span className="text-sm text-foreground">by</span>
            <InputGroup className="w-28">
              <InputGroupAddon>
                <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} className="size-3.5" />
              </InputGroupAddon>
              <InputGroupInput
                type="time"
                aria-label="Deadline"
                value={keeper.time}
                step={300}
                onChange={(event) => set({ time: event.target.value })}
                className="[&::-webkit-calendar-picker-indicator]:hidden"
              />
            </InputGroup>
            <Select value={keeper.day ?? ANY_DAY} items={dayItems} onValueChange={(day) => set({ day: day === ANY_DAY ? null : (String(day) as Weekday) })}>
              <SelectTrigger aria-label="Deadline day" className="h-7 w-32" disabled={!keeper.time}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(dayItems).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-sm text-foreground">, else</span>
            <PersonSelect label="Backup" value={keeper.backupId} empty={{ value: NOBODY, label: "Nobody" }} exclude={keeper.userId} onChange={(backupId) => set({ backupId })} />
          </>
        ) : null}
      </div>
      {keeper.userId && keeper.time ? (
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">In</span>
          <TimeZonePicker value={keeper.timeZone} onChange={(timeZone) => set({ timeZone })} />
        </div>
      ) : null}
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <HugeiconsIcon icon={InboxIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        {keeper.userId
          ? `${lanes > 1 ? "Each lane's result" : "Each result"} lands in their Inbox. ${keeper.backupId ? "If they can't open its folder, or it isn't kept by then, the backup gets it." : "Past the deadline it shows as late."}`
          : `${lanes > 1 ? "Each lane's result" : "Each result"} lands in your Inbox, In review.`}
      </p>
      {problem ? <p className="text-xs text-destructive">{problem}</p> : null}
    </div>
  );
}

/** A member of the workspace, or nobody. */
function PersonSelect({
  label,
  value,
  empty,
  exclude,
  onChange,
}: {
  label: string;
  value: string | null;
  empty: { value: string; label: string };
  exclude?: string | null;
  onChange: (userId: string | null) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const members = useQuery({ ...membersQuery(workspace.id), staleTime: 60_000 });
  const people = (members.data ?? []).filter((member) => member.userId !== exclude);
  const items: Record<string, string> = { [empty.value]: empty.label, ...Object.fromEntries(people.map((member) => [member.userId, member.name || member.email])) };
  return (
    <Select value={value ?? empty.value} items={items} onValueChange={(next) => onChange(next === empty.value ? null : String(next))}>
      <SelectTrigger aria-label={label} className="h-7 w-44 min-w-0">
        <SelectValue>
          {(key: string | null) =>
            key && key !== empty.value ? (
              <span className="flex min-w-0 items-center gap-1.5">
                <Avatar size="2xs" aria-hidden>
                  <AvatarFallback>{initials(items[key] ?? "")}</AvatarFallback>
                </Avatar>
                <span className="truncate">{items[key]}</span>
              </span>
            ) : (
              <span className="truncate text-muted-foreground">{empty.label}</span>
            )
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="min-w-52">
        <SelectItem value={empty.value}>
          <span className={cn("text-muted-foreground")}>{empty.label}</span>
        </SelectItem>
        {people.map((member) => (
          <SelectItem key={member.userId} value={member.userId}>
            <Avatar size="2xs" aria-hidden>
              <AvatarFallback>{initials(member.name || member.email)}</AvatarFallback>
            </Avatar>
            {member.name || member.email}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
