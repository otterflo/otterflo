import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Add01Icon, Alert02Icon, ArrowDown01Icon, ArrowUp01Icon, Cancel01Icon, CloudIcon, HugeiconsIcon, Key01Icon, LaptopIcon, ServerStack01Icon, UserGroupIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadError, SettingsCard, SettingsPage, SettingsRow, SettingsSection, SkeletonRows } from "@/features/settings/settings-page";
import { useRunners } from "@/features/runners/api";
import { useMyMacs } from "@/features/runners/macs-api";
import { installCommand } from "@/features/runners/setup-commands";
import type { Runner } from "@/features/runners/types";
import { placesQuery, runLocationSettingsQuery, runOrderQuery, usePatchRunLocationSettings, usePutRunOrder, useRunnerMembers } from "./api";
import { PlaceMark } from "./place-picker";
import type { Place, RunLocationSettings, RunOrder, RunOrderInput, WhenAway, WhenItCosts } from "./types";
import { billingLine, healthLine, KIND_WORDS, minutesText, MOVE_AFTER_OPTIONS, STATE_WORDS, stateTone, WHEN_AWAY_OPTIONS, WHEN_IT_COSTS_OPTIONS } from "./words";
import { HelpersOnMyPlanSetting } from "@/features/swarms/plan-setting";

/*
 * Settings › Where runs go (contracts/run-locations.md, "Screens"): the person's own run order in
 * this workspace, which runs with Automatic try in turn, what a fallback that costs does, and what
 * a working run does when its place goes away; their own servers with how each is; and, for owners
 * and admins, the workspace's bounds: which personal places people may use, whether fallbacks may
 * land on the workspace's keys, where runs Otterflo starts go, and which team servers members may
 * send runs to. Every change saves at once, as the other settings pages do.
 */

export function RunOrderPage() {
  const { workspace } = useActiveWorkspace();
  const admin = canManageWorkspace(workspace.role);
  const order = useQuery(runOrderQuery(workspace.id));
  const places = useQuery(placesQuery(workspace.id, null));
  return (
    <SettingsPage title="Where runs go" description="Runs you start with Automatic try your places in this order. A place that is asleep or offline passes the run to the next one.">
      {order.isError ? (
        <LoadError error={order.error} onRetry={() => void order.refetch()} />
      ) : !order.data || !places.data ? (
        <SkeletonRows rows={3} />
      ) : (
        <RunOrderSections order={order.data} places={places.data} workspaceId={workspace.id} workspaceName={workspace.name} />
      )}
      <ServersSection workspaceId={workspace.id} />
      {admin ? <WorkspaceSections workspaceId={workspace.id} workspaceName={workspace.name} role={workspace.role} /> : null}
    </SettingsPage>
  );
}

function RunOrderSections({ order, places, workspaceId, workspaceName }: { order: RunOrder; places: Place[]; workspaceId: string; workspaceName: string }) {
  const put = usePutRunOrder(workspaceId);
  const save = (input: Partial<RunOrderInput>) =>
    put.mutate(
      { order: order.order.map((place) => ({ where: place.where })), ...input },
      { onError: (error) => toast.error("Couldn't save your run order", { description: error instanceof Error ? error.message : undefined }) },
    );
  const wheres = order.order.map((place) => place.where);
  const move = (index: number, delta: number) => {
    const next = [...wheres];
    const [taken] = next.splice(index, 1);
    next.splice(index + delta, 0, taken!);
    save({ order: next.map((where) => ({ where })) });
  };
  const addable = places.filter((place) => !wheres.includes(place.where) && place.state !== "off");
  return (
    <>
      <SettingsSection title="Your run order" aside={`${order.order.length} of 5`}>
        <SettingsCard>
          <ol aria-label="Your run order" className="flex flex-col">
            {order.order.map((place, index) => (
              <li key={place.where} className="flex min-h-[56px] items-center gap-3 border-b border-border px-3.5 py-2 last:border-b-0">
                <span className="w-4 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{index + 1}</span>
                <PlaceMark place={place} size="lg" />
                <span className="flex min-w-0 flex-1 flex-col gap-px">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate text-sm font-medium text-foreground">{place.name}</span>
                    <StateWord place={place} />
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {place.kind === "cloud" ? "" : `${KIND_WORDS[place.kind]} · `}
                    {billingLine(place, { workspaceName })}
                  </span>
                  {place.reason && place.state !== "ready" ? <span className="truncate text-xs text-muted-foreground">{place.reason}</span> : null}
                </span>
                <span className="flex shrink-0 items-center gap-0.5">
                  <IconButton label={`Move ${place.name} up`} icon={ArrowUp01Icon} disabled={index === 0 || put.isPending} onClick={() => move(index, -1)} />
                  <IconButton label={`Move ${place.name} down`} icon={ArrowDown01Icon} disabled={index === order.order.length - 1 || put.isPending} onClick={() => move(index, 1)} />
                  <IconButton
                    label={`Take ${place.name} out`}
                    icon={Cancel01Icon}
                    disabled={order.order.length === 1 || put.isPending}
                    onClick={() => save({ order: wheres.filter((where) => where !== place.where).map((where) => ({ where })) })}
                  />
                </span>
              </li>
            ))}
          </ol>
          {addable.length && order.order.length < 5 ? (
            <div className="flex items-center gap-2 border-t border-border px-3.5 py-2.5">
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />
              <Select value="" items={Object.fromEntries(addable.map((place) => [place.where, place.name]))} onValueChange={(next) => next && save({ order: [...wheres, String(next)].map((where) => ({ where })) })}>
                <SelectTrigger aria-label="Add a place" className="h-[26px] w-64 rounded-sm text-[13px]">
                  <SelectValue placeholder="Add a place" />
                </SelectTrigger>
                <SelectContent>
                  {addable.map((place) => (
                    <SelectItem key={place.where} value={place.where}>
                      {place.name} · {KIND_WORDS[place.kind]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="When a run would cost money">
        <SettingsCard>
          <SettingsRow label="If the next place uses the workspace's keys or paid sandbox time" description="Your own plan never moves to someone's money without a yes.">
            <OptionSelect label="When a run would cost money" value={order.whenItCosts} options={WHEN_IT_COSTS_OPTIONS} disabled={put.isPending} onChange={(whenItCosts) => save({ whenItCosts: whenItCosts as WhenItCosts })} />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      {/* Agents a run starts, on the person's own plan (features/swarms). */}
      <HelpersOnMyPlanSetting order={order} saving={put.isPending} onChange={(on) => save({ helpersOnMyPlan: on })} />
      <SettingsSection title="When a working run's place goes away">
        <SettingsCard>
          <SettingsRow label="If its computer sleeps or its server goes offline" description="A run on a person’s own computer with changes in a repo folder always asks first.">
            <OptionSelect label="When a working run's place goes away" value={order.whenAway} options={WHEN_AWAY_OPTIONS} disabled={put.isPending} onChange={(whenAway) => save({ whenAway: whenAway as WhenAway })} />
          </SettingsRow>
          {order.whenAway !== "wait" ? (
            <SettingsRow label="After it has been away for">
              <OptionSelect
                label="After it has been away for"
                value={String(order.moveAfterSeconds)}
                options={MOVE_AFTER_OPTIONS.map((seconds) => ({ value: String(seconds), label: minutesText(seconds) }))}
                disabled={put.isPending}
                onChange={(seconds) => save({ moveAfterSeconds: Number(seconds) })}
              />
            </SettingsRow>
          ) : null}
        </SettingsCard>
      </SettingsSection>
    </>
  );
}

function StateWord({ place }: { place: Place }) {
  const tone = stateTone(place.state);
  if (place.kind === "cloud" && tone === "ok") return null;
  return <span className={cn("shrink-0 text-xs", tone === "ok" ? "text-success" : tone === "wait" ? "text-warning" : "text-muted-foreground")}>{STATE_WORDS[place.state]}</span>;
}

function IconButton({ label, icon, disabled, onClick }: { label: string; icon: typeof ArrowUp01Icon; disabled?: boolean; onClick: () => void }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <HugeiconsIcon icon={icon} strokeWidth={1.75} className="size-3.5" />
    </Button>
  );
}

function OptionSelect({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string; detail?: string }>;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <Select value={value} items={Object.fromEntries(options.map((option) => [option.value, option.label]))} onValueChange={(next) => next && onChange(String(next))} disabled={disabled}>
      <SelectTrigger aria-label={label} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <span className="flex flex-col">
              <span>{option.label}</span>
              {option.detail ? <span className="text-xs text-muted-foreground">{option.detail}</span> : null}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The person's own servers: how each is, and how to add one. */
function ServersSection({ workspaceId }: { workspaceId: string }) {
  const { servers, loaded } = useMyMacs(workspaceId);
  const install = installCommand(window.location.origin);
  return (
    <SettingsSection title="Your servers" count={servers.length || undefined}>
      {!loaded ? (
        <SkeletonRows rows={1} />
      ) : servers.length ? (
        <SettingsCard>
          {servers.map((server) => (
            <RunnerHealthRow key={server.id} runner={server} />
          ))}
        </SettingsCard>
      ) : (
        <SettingsCard className="gap-2 px-3.5 py-3.5">
          <span className="text-sm text-foreground">Run your own work on a Linux server, on your own Claude or ChatGPT plan.</span>
          <code className="truncate rounded-md bg-muted px-2.5 py-1.5 font-mono text-xs text-foreground">{install}</code>
          <span className="text-xs text-muted-foreground">Then approve the code it shows at {window.location.origin}/runner, as Just me.</span>
        </SettingsCard>
      )}
    </SettingsSection>
  );
}

/** A server's row: its name, online or offline, its health, and "Needs an update". */
export function RunnerHealthRow({ runner, action }: { runner: Runner; action?: React.ReactNode }) {
  const online = runner.status === "online";
  const health = healthLine(runner.health);
  return (
    <div className="flex min-h-[56px] items-center gap-3 border-b border-border px-3.5 py-2 last:border-b-0">
      <PlaceMark place={{ kind: runner.kind === "workspace" ? "runner" : runner.kind === "mac" ? "mac" : "server", state: online ? "ready" : runner.lastSeenAt ? "offline" : "unavailable" }} size="lg" />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm font-medium text-foreground">{runner.name}</span>
          <span className={cn("shrink-0 text-xs", online ? "text-success" : "text-muted-foreground")}>{online ? "Online" : runner.lastSeenAt ? "Offline" : "Waiting for its code"}</span>
          {runner.needsUpdate ? <UpdateBadge /> : null}
        </span>
        <span className={cn("flex min-w-0 items-center gap-1.5 truncate text-xs", health && !health.ok ? "text-warning" : "text-muted-foreground")}>
          {health && !health.ok ? <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" /> : null}
          <span className="truncate">
            {runner.needsUpdate ? `${runner.name} needs an update: run sudo otterflo-runner update there.` : (health?.text ?? (runner.version ? `otterflo-runner ${runner.version}` : "Not connected yet"))}
          </span>
        </span>
      </span>
      {action}
    </div>
  );
}

export function UpdateBadge() {
  return <span className="flex h-[18px] shrink-0 items-center rounded-sm bg-warning/15 px-1.5 text-2xs font-medium text-warning">Update needed</span>;
}

/** Owners and admins: the workspace's bounds on where runs go. */
function WorkspaceSections({ workspaceId, workspaceName, role }: { workspaceId: string; workspaceName: string; role: Parameters<typeof useRunners>[1] }) {
  const settings = useQuery(runLocationSettingsQuery(workspaceId));
  const patch = usePatchRunLocationSettings(workspaceId);
  const { runners } = useRunners(workspaceId, role);
  const members = useRunnerMembers(workspaceId);
  const teamServers = runners.filter((runner) => (runner.kind ?? "workspace") === "workspace");
  if (settings.isError) return <LoadError error={settings.error} onRetry={() => void settings.refetch()} />;
  if (!settings.data) return <SkeletonRows rows={3} />;
  const value = settings.data;
  const change = (next: Parameters<typeof patch.mutate>[0]) =>
    patch.mutate(next, { onError: (error) => toast.error("Couldn't save it", { description: error instanceof Error ? error.message : undefined }) });
  const startsOptions = [{ value: "cloud", label: "Otterflo cloud" }, ...teamServers.map((runner) => ({ value: `runner:${runner.id}`, label: runner.name }))];
  return (
    <>
      <SettingsSection title={`Places people in ${workspaceName} may use`} aside="Owners and admins">
        <SettingsCard>
          <AllowRow icon={LaptopIcon} label="Their own computers" description="Run my tasks on this computer, in the Otterflo app" value={value} field="mac" onChange={change} disabled={patch.isPending} />
          <AllowRow icon={ServerStack01Icon} label="Their own servers" description="A Linux server they set up, on their own plan" value={value} field="server" onChange={change} disabled={patch.isPending} />
          <AllowRow icon={CloudIcon} label="Their own cloud machines" description="Otterflo's sandbox time, signed in as them" value={value} field="machine" onChange={change} disabled={patch.isPending} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Fallbacks and Otterflo's own runs">
        <SettingsCard>
          <SettingsRow icon={Key01Icon} label={`Fallbacks onto ${workspaceName}'s keys`} description="When someone's own place is away and they said a fallback may cost">
            <OptionSelect
              label={`Fallbacks onto ${workspaceName}'s keys`}
              value={value.keysFallback}
              options={[
                { value: "within_budget", label: "Allowed, within budgets" },
                { value: "never", label: "Never: runs wait" },
              ]}
              disabled={patch.isPending}
              onChange={(keysFallback) => change({ keysFallback: keysFallback as RunLocationSettings["keysFallback"] })}
            />
          </SettingsRow>
          <SettingsRow icon={ServerStack01Icon} label="Runs Otterflo starts go to" description="Routines, API keys and agents, with Automatic">
            <OptionSelect label="Runs Otterflo starts go to" value={value.otterfloStarts.where} options={startsOptions} disabled={patch.isPending} onChange={(where) => change({ otterfloStarts: { where, then: where === "cloud" ? null : value.otterfloStarts.then } })} />
          </SettingsRow>
          {value.otterfloStarts.where !== "cloud" ? (
            <SettingsRow label="While that server is away">
              <OptionSelect
                label="While that server is away"
                value={value.otterfloStarts.then ?? "wait"}
                options={[
                  { value: "cloud", label: "Run them in Otterflo cloud" },
                  { value: "wait", label: "Wait for it" },
                ]}
                disabled={patch.isPending}
                onChange={(then) => change({ otterfloStarts: { where: value.otterfloStarts.where, then: then === "cloud" ? "cloud" : null } })}
              />
            </SettingsRow>
          ) : null}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Team servers members may use" count={teamServers.length || undefined}>
        {teamServers.length ? (
          <SettingsCard>
            {teamServers.map((runner) => (
              <RunnerHealthRow
                key={runner.id}
                runner={runner}
                action={
                  <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                    <HugeiconsIcon icon={UserGroupIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
                    Members can send runs
                    <Switch
                      checked={runner.members === true}
                      disabled={members.isPending}
                      aria-label={`Members can send runs to ${runner.name}`}
                      onCheckedChange={(on) => members.mutate({ runnerId: runner.id, members: on })}
                    />
                  </span>
                }
              />
            ))}
          </SettingsCard>
        ) : (
          <SettingsCard className="px-3.5 py-3.5">
            <span className="text-sm text-muted-foreground">No team servers yet. Add one in Settings › Runners, or approve a server's code for the workspace.</span>
          </SettingsCard>
        )}
      </SettingsSection>
    </>
  );
}

function AllowRow({
  icon,
  label,
  description,
  value,
  field,
  onChange,
  disabled,
}: {
  icon: typeof LaptopIcon;
  label: string;
  description: string;
  value: RunLocationSettings;
  field: keyof RunLocationSettings["allow"];
  onChange: (patch: { allow: Partial<RunLocationSettings["allow"]> }) => void;
  disabled?: boolean;
}) {
  const [on, setOn] = useState(value.allow[field]);
  return (
    <SettingsRow icon={icon} label={label} description={description} controlWidth="auto">
      <Switch
        checked={on}
        disabled={disabled}
        aria-label={label}
        onCheckedChange={(next) => {
          setOn(next);
          onChange({ allow: { [field]: next } });
        }}
      />
    </SettingsRow>
  );
}
