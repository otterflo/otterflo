import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { Face } from "@otterflo/ui/components/face";
import { Input } from "@otterflo/ui/components/input";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Add01Icon, ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { membersQuery } from "@/lib/api/queries";
import type { TaskTeam } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { PersonMenu } from "@/features/people/person-menu";
import { ChoiceMenu, LineWords, Problem, RemoveButton, TimeField } from "./editor-parts";
import { FolderPicker } from "./folder-picker";
import type { DraftProblem } from "./form";
import { checkerHint, LANE_LIMITS, newLane, newLaneInput, WEEKDAY_NAMES, WEEKDAYS, type KeeperDraft, type LaneDraft } from "./lanes";
import { TimeZonePicker } from "./time-zone-picker";
import type { Weekday } from "./types";

/*
 * The folders a routine works for, one run in each, and who checks what it makes (contracts/routines.md,
 * "Lanes" and "Keeper").
 */

export function LanesEditor({ lanes, teams, problems, onChange }: { lanes: readonly LaneDraft[]; teams: readonly TaskTeam[]; problems: readonly DraftProblem[]; onChange: (lanes: LaneDraft[]) => void }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const taken = new Set(lanes.map(({ teamId }) => teamId));
  const free = teams.filter(({ id }) => !taken.has(id));
  const set = (key: string, patch: Partial<LaneDraft>) => onChange(lanes.map((lane) => (lane.key === key ? { ...lane, ...patch } : lane)));
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {lanes.length ? (
        <ul aria-label="Lanes" className="flex min-w-0 flex-col rounded-xl border border-line-raised bg-card">
          {lanes.map((lane) => (
            <Lane
              key={lane.key}
              lane={lane}
              teams={teams}
              taken={taken}
              open={openKey === lane.key}
              problem={problems.find(({ laneKey }) => laneKey === lane.key)?.message}
              onToggle={() => setOpenKey(openKey === lane.key ? null : lane.key)}
              onChange={(patch) => set(lane.key, patch)}
              onRemove={() => onChange(lanes.filter(({ key }) => key !== lane.key))}
            />
          ))}
        </ul>
      ) : null}
      <Problem>{problems.find(({ laneKey }) => !laneKey)?.message}</Problem>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button variant="secondary" disabled={lanes.length >= LANE_LIMITS.lanes || !free.length} onClick={() => onChange([...lanes, newLane(free.find(({ isGeneral }) => !isGeneral) ?? free[0])])}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" />
          Add a lane
        </Button>
        <span className="min-w-0 flex-[1_1_240px] text-sm text-muted-foreground">
          {lanes.length ? "Each lane works in its own folder and nowhere else" : "One routine for several folders, such as a report for each client"}
        </span>
      </div>
    </div>
  );
}

/** One lane: what it is called and its folder, and behind a word what its run is told and who checks it. */
function Lane({
  lane,
  teams,
  taken,
  open,
  problem,
  onToggle,
  onChange,
  onRemove,
}: {
  lane: LaneDraft;
  teams: readonly TaskTeam[];
  /** The folders that have a lane. */
  taken: ReadonlySet<string | null>;
  open: boolean;
  problem?: string;
  onToggle: () => void;
  onChange: (patch: Partial<LaneDraft>) => void;
  onRemove: () => void;
}) {
  const team = teams.find(({ id }) => id === lane.teamId);
  const extras = lane.inputs.filter(({ name }) => name.trim()).length + (lane.keeperId ? 1 : 0);
  return (
    <li className="flex min-w-0 flex-col border-b border-line-subtle last:border-b-0">
      <div className="flex min-w-0 items-start gap-1.5 py-2 pr-2 pl-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <Input
            aria-label="Lane name"
            value={lane.name}
            maxLength={LANE_LIMITS.name}
            placeholder="Its name"
            aria-invalid={Boolean(problem) || undefined}
            onChange={(event) => onChange({ name: event.target.value })}
            className="min-w-32 flex-[1_1_8rem]"
          />
          <FolderPicker
            label="Lane folder"
            chosen={lane.teamId}
            isWrong={Boolean(problem) && !lane.teamId}
            choices={teams.map((entry) => ({ id: entry.id, name: entry.name, icon: <TeamFolderSquare team={entry} size={16} />, ...(entry.id !== lane.teamId && taken.has(entry.id) ? { note: "Has a lane", disabled: true } : {}) }))}
            onPick={(teamId) => {
              const picked = teams.find(({ id }) => id === teamId);
              // One that is called like its folder follows the folder.
              const isNamed = lane.name.trim() && lane.name !== team?.name;
              onChange({ teamId, ...(picked && !isNamed ? { name: picked.name } : {}) });
            }}
          />
          <Button variant="ghost" aria-expanded={open} onClick={onToggle} className="font-normal text-muted-foreground">
            More{extras ? <span className="tabular-nums">{extras}</span> : null}
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className={cn("size-3 transition-transform", open && "rotate-180")} />
          </Button>
        </div>
        <RemoveButton label={`Remove ${lane.name.trim() || "this lane"}`} onClick={onRemove} />
      </div>
      {open ? <LaneMore lane={lane} onChange={onChange} /> : null}
      <Problem className="px-3 pb-2.5">{problem}</Problem>
    </li>
  );
}

function LaneMore({ lane, onChange }: { lane: LaneDraft; onChange: (patch: Partial<LaneDraft>) => void }) {
  const setInput = (key: string, patch: { name?: string; value?: string }) => onChange({ inputs: lane.inputs.map((input) => (input.key === key ? { ...input, ...patch } : input)) });
  return (
    <div className="flex min-w-0 flex-col gap-2 px-3 pt-1 pb-3 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <LineWords>Checked by</LineWords>
        <PersonChoice label={`Who checks ${lane.name.trim() || "this lane"}`} value={lane.keeperId} noOne="The same as the others" onPick={(keeperId) => onChange({ keeperId })} />
      </div>
      {lane.inputs.map((input) => (
        <div key={input.key} className="flex min-w-0 items-start gap-1.5">
          <Input aria-label="What it is" value={input.name} maxLength={LANE_LIMITS.inputName} placeholder="Client" onChange={(event) => setInput(input.key, { name: event.target.value })} className="w-28 shrink-0" />
          <Textarea aria-label={input.name.trim() || "What it says"} value={input.value} maxLength={LANE_LIMITS.inputValue} placeholder="Fernway, a coffee roaster" onChange={(event) => setInput(input.key, { value: event.target.value })} rows={1} className="min-h-7 flex-1 rounded-md py-[3px]" />
          <RemoveButton label={`Remove ${input.name.trim() || "this"}`} onClick={() => onChange({ inputs: lane.inputs.filter(({ key }) => key !== input.key) })} />
        </div>
      ))}
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button variant="secondary" disabled={lane.inputs.length >= LANE_LIMITS.inputs} onClick={() => onChange({ inputs: [...lane.inputs, newLaneInput()] })}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" />
          Tell it more
        </Button>
        <span className="min-w-0 flex-[1_1_240px] text-muted-foreground">Only this lane’s run reads it, after the instructions</span>
      </div>
    </div>
  );
}

const ANY_DAY = "any";
const DAYS = [{ value: ANY_DAY, label: "any day" }, ...WEEKDAYS.map((day) => ({ value: day as string, label: WEEKDAY_NAMES[day] }))];

/** Who checks what it makes, by when, and who does it otherwise. */
export function CheckerEditor({ keeper, lanes, problem, onChange }: { keeper: KeeperDraft; lanes: readonly LaneDraft[]; problem?: string; onChange: (keeper: KeeperDraft) => void }) {
  const { me } = useActiveWorkspace();
  const set = (patch: Partial<KeeperDraft>) => onChange({ ...keeper, ...patch });
  const backup = usePerson(keeper.backupId);
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-2 text-sm">
        <PersonChoice label="Who checks it" value={keeper.userId} noOne="Nobody" onPick={(userId) => set({ userId, ...(userId === keeper.backupId ? { backupId: null } : {}) })} />
        {keeper.userId ? (
          <>
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
              <LineWords>by</LineWords>
              <TimeField label="By when" value={keeper.time} onChange={(time) => set({ time })} />
              {keeper.time ? <ChoiceMenu label="On which day" value={keeper.day ?? ANY_DAY} items={DAYS} onPick={(day) => set({ day: day === ANY_DAY ? null : (day as Weekday) })} /> : null}
            </span>
            {keeper.time ? <TimeZonePicker value={keeper.timeZone} onChange={(timeZone) => set({ timeZone })} /> : null}
            <span className="flex min-w-0 items-center gap-1.5">
              <LineWords>else</LineWords>
              <PersonChoice label="Who else" value={keeper.backupId} noOne="Nobody" exclude={keeper.userId} onPick={(backupId) => set({ backupId })} />
            </span>
          </>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">{checkerHint(keeper, { lanes, readerId: me.user.id, backupName: backup.name })}</p>
      <Problem>{problem}</Problem>
    </div>
  );
}

/** Somebody of the workspace, or nobody. */
function PersonChoice({ label, value, noOne, exclude, onPick }: { label: string; value: string | null; noOne: string; exclude?: string | null; onPick: (userId: string | null) => void }) {
  const person = usePerson(value);
  return (
    <PersonMenu
      value={value ? { type: "user", id: value, name: person.name } : null}
      noOne={noOne}
      exclude={exclude}
      onPick={(who) => onPick(who?.id ?? null)}
      trigger={
        <ChoiceButton icon={value ? <Face aria-hidden name={person.name} picture={person.picture} size={20} /> : undefined} aria-label={`${label}: ${value ? person.name : noOne}`}>
          {value ? person.name : noOne}
        </ChoiceButton>
      }
    />
  );
}

/** What somebody is called: until everyone is here, and once they left, nobody knows. */
function usePerson(userId: string | null): { name: string; picture?: string | null } {
  const { workspace } = useActiveWorkspace();
  const members = useQuery({ ...membersQuery(workspace.id), enabled: userId !== null }).data;
  const member = members?.find((each) => each.userId === userId);
  return { name: member ? member.name.trim() || member.email : members ? "Former member" : "…", picture: member?.image };
}
