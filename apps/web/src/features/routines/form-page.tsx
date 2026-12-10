import { useQuery } from "@tanstack/react-query";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { Textarea } from "@otterflo/ui/components/textarea";
import {
  Add01Icon,
  BubbleChatIcon,
  Cancel01Icon,
  CheckmarkSquare02Icon,
  Folder01Icon,
  HugeiconsIcon,
  InboxIcon,
  InformationCircleIcon,
  LockKeyIcon,
  Logout03Icon,
  Unlink04Icon,
  MinusSignIcon,
  PencilEdit02Icon,
  RepeatIcon,
  Shield01Icon,
  MagicWand01Icon,
  Wallet01Icon,
  FlashIcon,
} from "@otterflo/ui/lib/icons";
import { TASK_STATUSES, taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import type { Effort } from "@/lib/effort";
import { EffortSelect } from "@/features/chats/effort-select";
import { useActiveWorkspace, initials } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug } from "@/lib/links";
import type { AgentSettings } from "@/features/settings/api";
import { budgetsQuery } from "@/features/spend/api";
import { formatCents, monthLabel } from "@/features/spend/money";
import { modeAllowed, pickerAgents, RUN_MODES, runModeDescriptions, runModeLabels, type PickerAgent } from "@/features/tasks/picker-state";
import { useRunners } from "@/features/runners/api";
import { runnerIdOf, settleWhere, whereOptions, type WhereOption } from "@/features/runners/where";
import { showsWhere, WhereSelect } from "@/features/runners/where-picker";
import { settlePlace, showsPlaces, type PlaceChoices, type PlaceWhere } from "@/features/run-locations/choices";
import { PlaceSelect } from "@/features/run-locations/place-picker";
import { usePlaceChoices } from "@/features/run-locations/use-place-choices";
import { pickerQueries, projectsQuery } from "@/features/tasks/queries";
import { Breadcrumb, EmptyState, PageHeader, useTaskTeams, type TaskTeam } from "@/features/tasks/task-bits";
import { errorText, routineQuery, routinesApi, useStoreRoutine } from "./api";
import { localTimeZone } from "./cron";
import {
  canAddTrigger,
  createInput,
  dailyCap,
  draftFromRoutine,
  draftFromTemplate,
  draftProblems,
  emptyDraft,
  hasWebhook,
  LIMITS,
  overRoleCap,
  perRunCents,
  updateInput,
  type RoutineDraft,
} from "./form";
import { LANE_LIMITS, lanesPatch } from "./lanes";
import { KeeperEditor, LanesEditor } from "./lanes-editor";
import type { NewRoutineSearch } from "./paths";
import { draftFromProposal, findTeam, readProposal } from "./proposal";
import { TRIGGER_ICONS } from "./bits";
import { proposalStore, shownSecrets } from "./secret-store";
import { PluginPicker, PluginTriggerCard } from "./plugin-editor";
import { Segmented, TriggerEditor } from "./trigger-editors";
import { MAX_TRIGGERS, newTrigger, type TriggerDraft } from "./triggers";
import type { Routine, RunMode } from "./types";
import { AgentsItMayStart } from "@/features/swarms/routine-field";

/*
 * A new routine, and its owner's editor (W49): a name and its folder, the instruction, the agent
 * and model, one to five triggers, what each run does (post in its chat, or make a task and
 * start it), and its limits (mode, budget a run, runs a day). At the right, whose access it runs
 * with, what a day can cost at most, and when it pauses itself. Only the owner edits a routine
 * (`canEdit`); everyone else sees why.
 */

export function NewRoutinePage() {
  const search = useSearch({ strict: false }) as NewRoutineSearch;
  const { teams, byId, loading } = useTaskTeams();
  const { workspace } = useActiveWorkspace();
  const projects = useQuery(projectsQuery(workspace.id));
  const ready = !loading && (projects.isSuccess || projects.isError);

  const initial = useMemo(() => {
    if (!ready) return null;
    const zone = localTimeZone();
    const fallback = search.team && byId.has(search.team) ? search.team : (teams.find((team) => team.isGeneral)?.id ?? teams[0]?.id ?? null);
    const project = search.project ? (projects.data ?? []).find((item) => item.id === search.project) : undefined;
    const base = emptyDraft({ teamId: project?.teamId ?? fallback, projectId: project?.id ?? null, timeZone: zone });
    if (search.proposal) {
      const proposal = readProposal(proposalStore.get(search.proposal));
      if (proposal) {
        const team = findTeam(teams, proposal.team);
        const named = team && proposal.project ? (projects.data ?? []).find((item) => item.teamId === team.id && item.name.toLowerCase() === proposal.project!.toLowerCase()) : undefined;
        return draftFromProposal(proposal, { teamId: team?.id ?? base.teamId, projectId: named?.id ?? null }, zone);
      }
    }
    if (search.template) return draftFromTemplate(search.template, base, byId.get(base.teamId ?? "")?.name ?? "General");
    return base;
    // The form starts once; later changes to the address don't reset what was typed.
  }, [ready]);

  if (!initial) return <FormSkeleton />;
  return <RoutineForm initial={initial} routine={null} />;
}

export function EditRoutinePage() {
  const { workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { routine: string };
  const routineId = idFromSlug(params.routine) ?? "";
  const routine = useQuery({ ...routineQuery(workspace.id, routineId), enabled: Boolean(routineId), refetchInterval: false });
  const initial = useMemo(() => (routine.data ? draftFromRoutine(routine.data) : null), [routine.data?.id, routine.data?.updatedAt]);
  if (routine.isError || !routineId) return <EmptyState title="This routine isn't here" note={routine.error ? errorText(routine.error) : undefined} />;
  if (!routine.data || !initial) return <FormSkeleton />;
  if (!routine.data.canEdit) {
    return (
      <EmptyState
        icon={<HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.5} className="size-[18px]" />}
        title={`Only ${routine.data.owner.name} can change what it does`}
        note="It acts for its owner. Owners and admins can pause, resume or delete it, or take it over to change it."
        action={
          <Link {...at.routine(routine.data)} className="text-xs font-medium text-link hover:underline">
            Back to {routine.data.name}
          </Link>
        }
      />
    );
  }
  return <RoutineForm key={routine.data.id} initial={initial} routine={routine.data} />;
}

function FormSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy="true" aria-label="Loading">
      <div className="flex h-10 items-center border-b border-border px-4">
        <Skeleton className="h-4 w-56" />
      </div>
      <div className="flex flex-col gap-4 px-10 pt-6">
        <Skeleton className="h-9 w-96" />
        <Skeleton className="h-28 w-full max-w-[716px]" />
        <Skeleton className="h-40 w-full max-w-[716px]" />
      </div>
    </div>
  );
}

function RoutineForm({ initial, routine }: { initial: RoutineDraft; routine: Routine | null }) {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const store = useStoreRoutine(workspace.id);
  const { teams, byId } = useTaskTeams();
  const projects = useQuery(projectsQuery(workspace.id));
  const queries = pickerQueries(workspace.id);
  const agents = useQuery({ ...queries.agents, staleTime: 30_000 });
  const settings = useQuery({ ...queries.settings, staleTime: 30_000 });
  const providers = useQuery(queries.providers);
  const [draft, setDraft] = useState<RoutineDraft>(initial);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<{ field?: "budget" | "mode"; message: string } | null>(null);
  const nameId = useId();

  const set = (patch: Partial<RoutineDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setServerError(null);
  };

  // Owners' and admins' runners (W102); members have none, so their routines run on Otterflo cloud.
  const remote = useRunners(workspace.id, workspace.role);
  const runners = useMemo(
    () => pickerAgents(agents.data, { defaultModel: settings.data?.defaultModel, providers: providers.data }, remote.runners).runners,
    [agents.data, settings.data?.defaultModel, providers.data, remote.runners],
  );
  const agent = runners.find((entry) => entry.id === draft.agentId);
  const places = useMemo(() => {
    const model = agent?.models.find((choice) => choice.key === draft.modelKey);
    return whereOptions(remote.runners, { agent: agent?.entry, model: model ? { provider: model.provider, id: model.id } : null, providers: providers.data });
  }, [remote.runners, agent, draft.modelKey, providers.data]);
  // Run locations (contracts/run-locations.md, "The run picker"): Automatic, which is where the
  // workspace sends runs Otterflo starts, Otterflo cloud and the team servers. They replace the
  // runners above when the server lists places; what the routine keeps is the place settled here.
  const routinePlaces = usePlaceChoices(workspace.id, draft.agentId, { routine: true });
  const placeChoices = routinePlaces.choices;
  const routinePlace = placeChoices ? settlePlace(placeChoices, draft.where ?? "cloud") : null;
  const withPlace = (current: RoutineDraft): RoutineDraft =>
    routinePlace ? { ...current, where: routinePlace === "cloud" ? null : (routinePlace as `runner:${string}` | "auto") } : current;
  // An owner or admin made a member keeps their routine on its runner, but its firings fail to start
  // (only owners and admins send runs to a runner): saving moves it to Otterflo cloud.
  const leavesRunner = !remote.allowed && Boolean(routine?.agent.where) && routine?.agent.where !== "auto";
  useEffect(() => {
    if (leavesRunner) setDraft((current) => (current.where ? { ...current, where: null } : current));
  }, [leavesRunner]);
  /** A new agent or model keeps the routine's runner while it can take the run, else the first place that can. */
  const placeFor = (patch: Partial<RoutineDraft>): RoutineDraft["where"] => {
    // With places, the pick stays and is settled against the new agent's places.
    if (placeChoices) return draft.where;
    const next = runners.find((entry) => entry.id === (patch.agentId ?? draft.agentId));
    const key = patch.modelKey !== undefined ? patch.modelKey : draft.modelKey;
    const model = next?.models.find((choice) => choice.key === key);
    const options = whereOptions(remote.runners, { agent: next?.entry, model: model ? { provider: model.provider, id: model.id } : null, providers: providers.data });
    const settled = settleWhere(options, draft.where === "auto" ? "cloud" : (draft.where ?? "cloud"), { loaded: remote.loaded });
    return runnerIdOf(settled) ? (settled as `runner:${string}`) : null;
  };

  // A new routine starts with the workspace's default agent and its default model.
  useEffect(() => {
    if (!agents.data || !settings.data) return;
    if (draft.agentId && runners.some((entry) => entry.id === draft.agentId)) {
      const current = runners.find((entry) => entry.id === draft.agentId)!;
      if (current.models.length && !current.models.some((model) => model.key === draft.modelKey)) set({ modelKey: current.models[0]!.key });
      return;
    }
    const preferred = runners.find((entry) => entry.id === settings.data.defaultAgent && entry.available) ?? runners.find((entry) => entry.available);
    if (preferred) set({ agentId: preferred.id, modelKey: preferred.models[0]?.key ?? null });
  }, [agents.data, settings.data, runners]);

  const team = draft.teamId ? byId.get(draft.teamId) : undefined;
  const project = draft.projectId ? (projects.data ?? []).find((item) => item.id === draft.projectId) : undefined;
  const folderName = project?.name ?? team?.name ?? "this folder";
  const maxRunMode: RunMode = settings.data?.maxRunMode ?? "full_access";
  const roleCap = settings.data?.runBudgetCaps?.[workspace.role] ?? null;
  const problems = draftProblems(draft);
  const shownProblems = tried ? problems : [];
  const problemFor = (field: string) => shownProblems.find((problem) => problem.field === field && !problem.triggerKey)?.message;
  const modeTooHigh = !modeAllowed(draft.mode, maxRunMode);
  const budgetOver = overRoleCap(draft, roleCap);

  const back = () => void navigate(routine ? at.routine(routine) : team ? at.teamRoutines(team) : at.routines());

  const save = async () => {
    setTried(true);
    if (problems.length || modeTooHigh || budgetOver) return;
    setSaving(true);
    setServerError(null);
    try {
      let saved: Routine;
      if (routine) {
        const input = updateInput(withPlace(draft), routine);
        if (Object.keys(input).length === 0) {
          back();
          return;
        }
        saved = await routinesApi.update(routine.id, input);
      } else {
        saved = await routinesApi.create(workspace.id, createInput(withPlace(draft)));
      }
      if (saved.webhookSecret) shownSecrets.put(saved.id, saved.webhookSecret);
      store(saved);
      toast.success(routine ? "Saved" : `${saved.name} is on`, {
        description: routine ? undefined : saved.triggers.some((trigger) => trigger.kind === "webhook") ? "Copy its signing secret now: it's shown once." : "It runs on its own from now on.",
      });
      void navigate(at.routine(saved));
    } catch (error) {
      const message = errorText(error);
      if (isApiError(error, "run_budget_over_cap")) setServerError({ field: "budget", message });
      else if (isApiError(error) && error.status === 403 && /mode/i.test(message)) setServerError({ field: "mode", message });
      else {
        setServerError({ message });
        toast.error(routine ? "Couldn't save" : "Couldn't create the routine", { description: message });
      }
    } finally {
      setSaving(false);
    }
  };

  const setTrigger = (key: string, next: TriggerDraft) => set({ triggers: draft.triggers.map((trigger) => (trigger.key === key ? next : trigger)) });
  const removeTrigger = (key: string) => set({ triggers: draft.triggers.filter((trigger) => trigger.key !== key) });
  const addTrigger = (kind: Exclude<TriggerDraft["kind"], "plugin">) => {
    const zone = draft.triggers.find((trigger) => trigger.kind === "schedule");
    set({ triggers: [...draft.triggers, newTrigger(kind, zone?.kind === "schedule" ? zone.schedule.timeZone : localTimeZone())] });
  };

  const crumbs = routine
    ? [{ label: team?.name ?? routine.folder.name, ...(team ? at.teamRoutines(team) : at.routines()) }, { label: "Routines", ...at.routines() }, { label: routine.name, ...at.routine(routine) }, { label: "Edit" }]
    : [{ label: team?.name ?? "Routines", ...(team ? at.teamRoutines(team) : at.routines()) }, { label: "Routines", ...at.routines() }, { label: "New routine" }];

  return (
    <ShortcutScope page className="flex min-h-0 flex-1 flex-col bg-background">
      <PageHeader
        actions={
          <>
            <Button variant="ghost" shortcut="escape" onClick={back} disabled={saving}>
              Cancel
            </Button>
            <Button shortcut="mod+enter" loading={saving} onClick={() => void save()}>
              {routine ? "Save" : "Create routine"}
            </Button>
          </>
        }
      >
        <Breadcrumb team={team} crumbs={crumbs} />
      </PageHeader>
      <div className="flex min-h-0 flex-1">
        <form
          className="min-w-0 flex-1 overflow-y-auto"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
          noValidate
        >
          <div className="flex max-w-[796px] flex-col gap-6 px-10 pt-6 pb-16">
            {serverError && !serverError.field ? (
              <p role="alert" className="rounded-md border border-destructive/20 bg-destructive/6 px-3 py-2 text-sm text-destructive">
                {serverError.message}
              </p>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted">
                  <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.6} aria-hidden className="size-5 text-foreground" />
                </span>
                <input
                  id={nameId}
                  aria-label="Name"
                  autoFocus={!routine}
                  value={draft.name}
                  maxLength={LIMITS.name}
                  placeholder="Name it, such as Morning brief"
                  onChange={(event) => set({ name: event.target.value })}
                  aria-invalid={Boolean(problemFor("name"))}
                  className="h-9 min-w-0 flex-1 rounded-md bg-transparent px-1 text-xl leading-7 font-semibold text-foreground outline-none placeholder:text-muted-foreground/70 hover:bg-accent/60"
                />
                <FolderPicker teams={teams} projects={projects.data ?? []} teamId={draft.teamId} projectId={draft.projectId} onChange={(teamId, projectId) => set({ teamId, projectId })} invalid={Boolean(problemFor("folder"))} />
              </div>
              <input
                aria-label="Description"
                value={draft.description}
                maxLength={LIMITS.description}
                placeholder="Add a short description"
                onChange={(event) => set({ description: event.target.value })}
                className="ml-12 h-6 rounded-sm bg-transparent px-1 text-sm text-muted-foreground outline-none placeholder:text-muted-foreground/60 hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:text-foreground"
              />
              <FieldProblem message={problemFor("name") ?? problemFor("folder")} className="ml-12" />
            </div>

            <Section title="Instruction">
              <Textarea
                aria-label="Instruction"
                value={draft.instruction}
                maxLength={LIMITS.instruction}
                placeholder="What should the agent do each time? It runs as you, inside your access."
                onChange={(event) => set({ instruction: event.target.value })}
                aria-invalid={Boolean(problemFor("instruction"))}
                className="min-h-28 text-sm leading-5"
              />
              <FieldProblem message={problemFor("instruction")} />
            </Section>

            <Section title="Agent and model">
              <AgentAndModel
                runners={runners}
                loading={agents.isPending || settings.isPending}
                agentId={draft.agentId}
                modelKey={draft.modelKey}
                effort={draft.effort}
                agent={agent}
                onChange={(patch) => set({ ...patch, where: placeFor(patch) })}
              />
              {placeChoices && routinePlace ? (
                showsPlaces(placeChoices) ? (
                  <RunsOnPlace
                    choices={placeChoices}
                    value={routinePlace}
                    onChange={(where) => set({ where: where === "cloud" ? null : (where as `runner:${string}` | "auto") })}
                    workspaceName={workspace.name}
                    harness={draft.agentId}
                  />
                ) : null
              ) : routinePlaces.loaded && showsWhere(places) ? (
                <RunsOn places={places} where={draft.where === "auto" ? null : draft.where} onChange={(where) => set({ where })} />
              ) : null}
              {leavesRunner ? (
                <p className="flex items-center gap-1.5 pt-2 text-xs text-muted-foreground">
                  <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
                  It ran on a runner, which only owners and admins can send runs to. Saving moves it to Otterflo cloud.
                </p>
              ) : null}
            </Section>

            <Section
              title="Triggers"
              note={`${draft.triggers.length} of ${MAX_TRIGGERS} · any one starts a run`}
            >
              <div className="flex flex-col gap-2">
                {draft.triggers.map((trigger) =>
                  trigger.kind === "plugin" ? (
                    <PluginTriggerCard
                      key={trigger.key}
                      workspaceId={workspace.id}
                      draft={trigger}
                      folder={draft.teamId ? { teamId: draft.teamId, projectId: draft.projectId ?? null } : null}
                      action={draft.action}
                      showProblem={tried}
                      onChange={(next) => setTrigger(trigger.key, next)}
                      onRemove={() => removeTrigger(trigger.key)}
                    />
                  ) : (
                    <TriggerEditor
                      key={trigger.key}
                      draft={trigger}
                      folderName={folderName}
                      showProblem={tried}
                      onChange={(next) => setTrigger(trigger.key, next)}
                      onRemove={draft.triggers.length > 1 || trigger.kind !== "schedule" ? () => removeTrigger(trigger.key) : undefined}
                    />
                  ),
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-muted-foreground">Add</span>
                {(["schedule", "event", "webhook"] as const).map((kind) => (
                  <Button
                    key={kind}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!canAddTrigger(draft) || (kind === "webhook" && hasWebhook(draft))}
                    onClick={() => addTrigger(kind)}
                    className="border-dashed"
                  >
                    <HugeiconsIcon icon={TRIGGER_ICONS[kind]} strokeWidth={1.75} data-icon="inline-start" />
                    {kind === "schedule" ? "Schedule" : kind === "event" ? "Event" : "Webhook"}
                  </Button>
                ))}
                <PluginPicker
                  workspaceId={workspace.id}
                  folder={draft.teamId ? { teamId: draft.teamId, projectId: draft.projectId ?? null, name: folderName } : null}
                  action={draft.action}
                  disabled={!canAddTrigger(draft) || !draft.teamId}
                  isNew={!draft.triggers.some((trigger) => trigger.kind === "plugin")}
                  onPick={(trigger) => set({ triggers: [...draft.triggers.map((item) => (item.kind === "plugin" ? { ...item, open: false } : item)), trigger] })}
                />
                <span className="flex-1" />
                <span className="text-xs text-muted-foreground">Schedules run at most every 5 min</span>
              </div>
              <FieldProblem message={shownProblems.find((problem) => problem.field === "triggers" && !problem.triggerKey)?.message} />
            </Section>

            <Section title="Lanes" note={draft.lanes.length ? `${draft.lanes.length} · a run in each folder at every firing` : "Optional · run it for each of several folders"}>
              <LanesEditor lanes={draft.lanes} teams={teams} problems={shownProblems} onChange={(lanes) => set(lanesPatch(draft, lanes))} />
              <FieldProblem message={problemFor("lanes")} />
            </Section>

            <Section title="Each run">
              <EachRun draft={draft} folderName={folderName} ownerName={me.user.name} teamKey={team?.key} onChange={set} problem={problemFor("taskTitle")} />
            </Section>

            {draft.action === "task" || draft.keeper.userId ? (
              <Section title="Keeper" note="Who keeps what it makes, and by when">
                <KeeperEditor keeper={draft.keeper} lanes={draft.lanes.length} problem={problemFor("keeper")} onChange={(keeper) => set({ keeper })} />
              </Section>
            ) : null}

            <Section title="Limits">
              <div className="flex flex-col rounded-lg border border-border">
                <LimitRow title="Mode" note={runModeDescriptions[draft.mode]}>
                  <Segmented
                    label="Mode"
                    value={draft.mode}
                    onChange={(mode) => set({ mode })}
                    options={RUN_MODES.map((mode) => ({
                      value: mode,
                      label: (
                        <>
                          <HugeiconsIcon icon={mode === "ask_before_changes" ? Shield01Icon : mode === "accept_edits" ? PencilEdit02Icon : mode === "auto" ? MagicWand01Icon : FlashIcon} strokeWidth={1.75} />
                          {runModeLabels[mode]}
                        </>
                      ),
                      disabled: !modeAllowed(mode, maxRunMode) && mode !== draft.mode,
                      hint: !modeAllowed(mode, maxRunMode) ? `This workspace allows up to ${runModeLabels[maxRunMode]}` : undefined,
                    }))}
                  />
                </LimitRow>
                {modeTooHigh || serverError?.field === "mode" ? (
                  <p className="border-t border-border px-3 py-1.5 text-xs text-destructive">
                    {serverError?.field === "mode" ? serverError.message : `This workspace allows up to ${runModeLabels[maxRunMode]}.`}
                  </p>
                ) : null}
                {/* Plan first (contracts/agent-runs.md): each run waits for its owner to approve a plan, then works in the mode above. */}
                <LimitRow title="Plan first" note="Each run plans first and waits for your approval before it changes anything">
                  <Switch aria-label="Plan first" checked={draft.planFirst ?? false} onCheckedChange={(on) => set({ planFirst: on === true })} />
                </LimitRow>
                <LimitRow title="Budget per run" note="Stops at the end of the step that hits it">
                  <InputGroup className="w-36" aria-invalid={Boolean(problemFor("budget")) || budgetOver}>
                    <InputGroupAddon>$</InputGroupAddon>
                    <InputGroupInput
                      aria-label="Budget per run, in dollars"
                      inputMode="decimal"
                      value={draft.budget}
                      placeholder={settings.data ? (settings.data.defaultBudget.maxCostCents / 100).toFixed(2) : ""}
                      onChange={(event) => set({ budget: event.target.value })}
                      aria-invalid={Boolean(problemFor("budget")) || budgetOver}
                    />
                    <InputGroupAddon align="end" className="text-xs">
                      a run
                    </InputGroupAddon>
                  </InputGroup>
                </LimitRow>
                {problemFor("budget") || budgetOver || serverError?.field === "budget" ? (
                  <p className="border-t border-border px-3 py-1.5 text-xs text-destructive">
                    {serverError?.field === "budget" ? serverError.message : (problemFor("budget") ?? `Your role may give one run at most ${formatCents(roleCap ?? 0)}.`)}
                  </p>
                ) : null}
                {draft.lanes.length ? (
                  <LimitRow title="Lanes at once" note="Lanes past it wait for a free slot">
                    <Stepper label="Lanes at once" value={draft.maxLanesAtOnce} min={1} max={LANE_LIMITS.maxLanesAtOnce} onChange={(maxLanesAtOnce) => set({ maxLanesAtOnce })} />
                  </LimitRow>
                ) : null}
                <LimitRow
                  title="Runs per day"
                  note={
                    <span className="flex items-center gap-1">
                      <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3" />
                      {draft.lanes.length ? "Each lane's run counts. One run at a time in each lane." : "One run at a time. A firing during a run is skipped."}
                    </span>
                  }
                >
                  <Stepper value={draft.maxRunsPerDay} min={1} max={LIMITS.maxRunsPerDay} onChange={(maxRunsPerDay) => set({ maxRunsPerDay })} />
                </LimitRow>
                {problemFor("maxRunsPerDay") ? <p className="border-t border-border px-3 py-1.5 text-xs text-destructive">{problemFor("maxRunsPerDay")}</p> : null}
                {/* Agents each run may start (features/swarms): none until its owner says. */}
                <AgentsItMayStart value={draft.maxHelpers ?? 0} onChange={(maxHelpers) => set({ maxHelpers })} routine={routine} />
              </div>
            </Section>
          </div>
        </form>
        <Summary draft={draft} settings={settings.data} agent={agent} team={team} folderName={folderName} roleCap={roleCap} />
      </div>
    </ShortcutScope>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <div className="flex items-baseline gap-2">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </div>
      {children}
    </section>
  );
}

function FieldProblem({ message, className }: { message?: string; className?: string }) {
  return message ? (
    <p role="alert" className={cn("text-xs text-destructive", className)}>
      {message}
    </p>
  ) : null;
}

function LimitRow({ title, note, children }: { title: string; note: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-13 items-center gap-4 border-b border-border px-3 py-2 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm text-foreground">{title}</span>
        <span className="text-xs text-muted-foreground">{note}</span>
      </div>
      {children}
    </div>
  );
}

function Stepper({ label = "Runs per day", value, min, max, onChange }: { label?: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (raw: string) => {
    const number = Number(raw.replace(/\D/g, ""));
    if (Number.isFinite(number) && raw.trim()) onChange(Math.min(max, Math.max(min, Math.round(number))));
    else setText(String(value));
  };
  return (
    <div className="flex h-7 items-center rounded-md border border-input bg-field" role="group" aria-label={label}>
      <button type="button" aria-label="One fewer" disabled={value <= min} onClick={() => onChange(value - 1)} className="flex size-7 items-center justify-center rounded-l-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent disabled:opacity-40">
        <HugeiconsIcon icon={MinusSignIcon} strokeWidth={2} className="size-3.5" />
      </button>
      <input
        aria-label={label}
        inputMode="numeric"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={(event) => commit(event.target.value)}
        className="h-7 w-12 border-x border-input bg-transparent text-center text-sm text-foreground tabular-nums outline-none focus-visible:bg-accent/60"
      />
      <button type="button" aria-label="One more" disabled={value >= max} onClick={() => onChange(value + 1)} className="flex size-7 items-center justify-center rounded-r-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent disabled:opacity-40">
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} className="size-3.5" />
      </button>
    </div>
  );
}

// Folder ----------------------------------------------------------------------------------------

function FolderPicker({
  teams,
  projects,
  teamId,
  projectId,
  onChange,
  invalid,
}: {
  teams: readonly TaskTeam[];
  projects: ReadonlyArray<{ id: string; name: string; teamId: string | null; status?: string | null }>;
  teamId: string | null;
  projectId: string | null;
  onChange: (teamId: string, projectId: string | null) => void;
  invalid: boolean;
}) {
  const open = projects.filter((item) => item.teamId && item.status !== "completed" && item.status !== "canceled");
  const items: Record<string, string> = {};
  for (const team of teams) {
    items[team.id] = team.name;
    for (const item of open.filter((entry) => entry.teamId === team.id)) items[`${team.id}/${item.id}`] = `${team.name} / ${item.name}`;
  }
  const value = teamId ? (projectId ? `${teamId}/${projectId}` : teamId) : null;
  const team = teams.find((entry) => entry.id === teamId);
  return (
    <Select
      value={value}
      items={items}
      onValueChange={(next) => {
        const [team, project] = String(next).split("/");
        if (team) onChange(team, project ?? null);
      }}
    >
      <SelectTrigger aria-label="Folder" aria-invalid={invalid} className="max-w-60 min-w-36">
        <SelectValue placeholder="Pick a folder">
          {(key: string | null) =>
            key ? (
              <span className="flex min-w-0 items-center gap-2">
                <TeamFolderSquare team={team} size={16} />
                <span className="truncate">{items[key]}</span>
              </span>
            ) : (
              <span className="text-muted-foreground">Pick a folder</span>
            )
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="end" className="min-w-56">
        <SelectGroup>
          <SelectLabel>Teamspaces</SelectLabel>
          {teams.map((entry) => (
            <FolderItems key={entry.id} team={entry} projects={open.filter((item) => item.teamId === entry.id)} />
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}


function FolderItems({ team, projects }: { team: TaskTeam; projects: ReadonlyArray<{ id: string; name: string }> }) {
  return (
    <>
      <SelectItem value={team.id}>
        <TeamFolderSquare team={team} size={16} />
        {team.name}
      </SelectItem>
      {projects.map((project) => (
        <SelectItem key={project.id} value={`${team.id}/${project.id}`} className="pl-7">
          <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} className="size-4 text-muted-foreground" />
          {project.name}
        </SelectItem>
      ))}
    </>
  );
}

// Agent and model -------------------------------------------------------------------------------

function AgentAndModel({
  runners,
  loading,
  agentId,
  modelKey,
  effort,
  agent,
  onChange,
}: {
  runners: readonly PickerAgent[];
  loading: boolean;
  agentId: string | null;
  modelKey: string | null;
  effort: Effort | null;
  agent: PickerAgent | undefined;
  onChange: (patch: Partial<RoutineDraft>) => void;
}) {
  if (loading) return <Skeleton className="h-7 w-full" />;
  const agentItems = Object.fromEntries(runners.map((entry) => [entry.id, entry.name]));
  const models = agent?.models ?? [];
  const modelItems = Object.fromEntries(models.map((model) => [model.key, model.label]));
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <Select
        value={agentId}
        items={agentItems}
        onValueChange={(id) => {
          const next = runners.find((entry) => entry.id === id);
          if (next?.available) onChange({ agentId: next.id, modelKey: next.models[0]?.key ?? null, ...(next.kind === "builtin" ? {} : { effort: null }) });
        }}
      >
        <SelectTrigger aria-label="Agent" className="w-full">
          <SelectValue placeholder="The workspace's default agent">
            {(id: string | null) => {
              const entry = runners.find((candidate) => candidate.id === id);
              return entry ? (
                <span className="flex min-w-0 items-center gap-2">
                  <AgentLogo agent={{ id: entry.id, logo: entry.logo, kind: entry.kind === "builtin" ? "builtin" : entry.kind }} size={16} builtInMark="sparkle" />
                  <span className="truncate">{entry.name}</span>
                </span>
              ) : (
                <span className="text-muted-foreground">The workspace's default agent</span>
              );
            }}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {runners.map((entry) => (
            <SelectItem key={entry.id} value={entry.id} disabled={!entry.available}>
              <AgentLogo agent={{ id: entry.id, logo: entry.logo, kind: entry.kind === "builtin" ? "builtin" : entry.kind }} size={16} builtInMark="sparkle" />
              <span className="min-w-0 flex-1 truncate">{entry.name}</span>
              {entry.reason ? <span className="shrink-0 text-xs text-muted-foreground">{entry.reason.short}</span> : null}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {models.length ? (
        <Select value={modelKey} items={modelItems} onValueChange={(key) => onChange({ modelKey: String(key) })}>
          <SelectTrigger aria-label="Model" className="w-full">
            <SelectValue placeholder="Its default model">
              {(key: string | null) => {
                const model = models.find((candidate) => candidate.key === key);
                return model ? (
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate">{model.label}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{model.detail}</span>
                  </span>
                ) : (
                  <span className="text-muted-foreground">Its default model</span>
                );
              }}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {models.map((model) => (
              <SelectItem key={model.key} value={model.key}>
                <span className="min-w-0 flex-1 truncate">{model.label}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{model.detail}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : agent ? (
        <span className="flex h-7 items-center text-xs text-muted-foreground">{agent.name} brings its own model</span>
      ) : null}
      {/* How hard its runs think: the built-in agent's (contracts/model-routing.md). */}
      {agent?.kind === "builtin" ? <EffortSelect value={effort} defaultLabel="Default effort" onChange={(next) => onChange({ effort: next })} /> : null}
    </div>
  );
}

/** Runs on (W102): Otterflo cloud or one of the person's runners, kept with the routine for every firing. */
function RunsOn({
  places,
  where,
  onChange,
}: {
  places: readonly WhereOption[];
  where: `runner:${string}` | null;
  onChange: (where: `runner:${string}` | null) => void;
}) {
  return (
    <RunsOnFrame>
      <WhereSelect options={places} value={where ?? "cloud"} onChange={(next) => onChange(runnerIdOf(next) ? (next as `runner:${string}`) : null)} />
    </RunsOnFrame>
  );
}

/**
 * Runs on with run locations (contracts/run-locations.md): Automatic, where the workspace sends
 * runs Otterflo starts ("otterfloStarts"), then Otterflo cloud and the team servers, never a
 * person's own Mac or server.
 */
function RunsOnPlace({
  choices,
  value,
  onChange,
  workspaceName,
  harness,
}: {
  choices: PlaceChoices;
  value: PlaceWhere;
  onChange: (where: PlaceWhere) => void;
  workspaceName: string;
  harness: string | null;
}) {
  const names = choices.order.map((place) => place.name);
  return (
    <RunsOnFrame>
      <PlaceSelect
        places={choices.places}
        order={choices.order}
        value={value}
        onChange={onChange}
        workspaceName={workspaceName}
        harness={harness}
        automaticNote={names.length ? `Where Otterflo's own runs go: ${names.join(", then ")}` : "Where Otterflo's own runs go"}
      />
    </RunsOnFrame>
  );
}

function RunsOnFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 pt-2">
      <span className="text-xs font-medium text-muted-foreground">Runs on</span>
      {children}
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        Kept with the routine and used by every firing
      </span>
    </div>
  );
}

// Each run ----------------------------------------------------------------------------------

const TASK_STATUS_CHOICES = (TASK_STATUSES as readonly string[]).filter((status) => status === "backlog" || status === "todo");

function EachRun({
  draft,
  folderName,
  ownerName,
  teamKey,
  onChange,
  problem,
}: {
  draft: RoutineDraft;
  folderName: string;
  ownerName: string;
  teamKey?: string;
  onChange: (patch: Partial<RoutineDraft>) => void;
  problem?: string;
}) {
  // Lanes run as tasks: a chat holds one run at a time (contracts/routines.md, "Lanes").
  const lanes = draft.lanes.length > 0;
  const card = (kind: "chat" | "task", title: string, badge: string | null, picture: ReactNode) => {
    const on = draft.action === kind;
    const off = lanes && kind === "chat";
    return (
      <button
        type="button"
        role="radio"
        aria-checked={on}
        disabled={off}
        title={off ? "A routine with lanes makes a task in each lane's folder" : undefined}
        onClick={() => onChange({ action: kind })}
        className={cn(
          "flex min-h-24 flex-col gap-3 rounded-lg border p-3 text-left outline-none disabled:opacity-50",
          on ? "border-primary/40 bg-tint/60 hover:bg-tint focus-visible:bg-tint" : "border-border bg-background hover:bg-accent/50 focus-visible:border-border-focus",
        )}
      >
        <span className="flex items-center gap-2.5">
          <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-full border", on ? "border-primary bg-primary" : "border-border-focus bg-background")}>
            {on ? <span className="size-1.5 rounded-full bg-primary-foreground" /> : null}
          </span>
          <span className="flex-1 text-sm font-medium text-foreground">{title}</span>
          {badge ? <span className="text-xs text-muted-foreground">{badge}</span> : null}
        </span>
        <span aria-hidden className="flex items-center gap-2 pl-6">
          {picture}
        </span>
      </button>
    );
  };
  const tick = <span className="h-px w-3 bg-border-focus" />;
  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="Each run" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {card(
          "chat",
          "Posts in its own chat",
          "Default",
          <>
            <span className="flex size-5 items-center justify-center rounded-[5px] border border-border bg-background">
              <HugeiconsIcon icon={RepeatIcon} strokeWidth={2} className="size-3 text-muted-foreground" />
            </span>
            {tick}
            <span className="flex h-6 items-center gap-1.5 rounded-sm border border-border bg-background px-2 text-xs text-foreground">
              <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.75} className="size-3.5" />
              {draft.name.trim() || "Its chat"}
            </span>
          </>,
        )}
        {card(
          "task",
          lanes ? "Creates a task in each lane and starts it" : "Creates a task and starts it",
          null,
          <>
            <span className="flex size-5 items-center justify-center rounded-[5px] border border-border bg-background">
              <HugeiconsIcon icon={RepeatIcon} strokeWidth={2} className="size-3 text-muted-foreground" />
            </span>
            {tick}
            <span className="flex h-6 items-center gap-1.5 rounded-sm border border-border bg-background px-2 text-xs text-foreground">
              <HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.75} className="size-3.5" />
              {teamKey ? `${teamKey}-…` : "Task"} <span className="text-muted-foreground">In review</span>
            </span>
            {tick}
            <span className="flex size-5 items-center justify-center rounded-full border border-border bg-background text-[8px] font-semibold text-foreground">{initials(ownerName)}</span>
          </>,
        )}
      </div>
      {draft.action === "task" ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <div className="flex items-center gap-3">
            <span className="w-20 shrink-0 text-xs text-muted-foreground">Task title</span>
            <Input
              aria-label="Task title"
              value={draft.taskTitle}
              maxLength={LIMITS.title}
              onChange={(event) => onChange({ taskTitle: event.target.value })}
              aria-invalid={Boolean(problem)}
              className="min-w-0 flex-1"
            />
            <Select
              value={draft.taskStatus}
              items={Object.fromEntries(TASK_STATUS_CHOICES.map((status) => [status, taskStatusLabels[status as keyof typeof taskStatusLabels]]))}
              onValueChange={(status) => onChange({ taskStatus: String(status) })}
            >
              <SelectTrigger aria-label="Its status before the run" className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TASK_STATUS_CHOICES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {taskStatusLabels[status as keyof typeof taskStatusLabels]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <p className="pl-23 text-xs text-muted-foreground">
            <code className="font-mono">{"{{routine}}"}</code>, <code className="font-mono">{"{{date}}"}</code>, <code className="font-mono">{"{{time}}"}</code> and{" "}
            <code className="font-mono">{"{{trigger}}"}</code> are filled in.{" "}
            {lanes ? (
              <>
                <code className="font-mono">{"{{lane}}"}</code> is the lane's name. Each lane's task goes on its own folder's board and lands In review for its keeper.
              </>
            ) : (
              <>Tasks go on {folderName}'s board and land In review for {draft.keeper.userId ? "the keeper" : "you"}.</>
            )}
          </p>
          <FieldProblem message={problem} className="pl-23" />
          <div className="flex items-start gap-3">
            <span className="w-20 shrink-0 pt-1.5 text-xs text-muted-foreground">Description</span>
            <Textarea
              aria-label="Task description"
              value={draft.taskDescription}
              maxLength={LIMITS.taskDescription}
              placeholder="Optional: what the task says, before the instruction"
              onChange={(event) => onChange({ taskDescription: event.target.value })}
              className="min-h-16 min-w-0 flex-1 text-sm"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

// The summary at the right ------------------------------------------------------------------------

function Summary({
  draft,
  settings,
  agent,
  team,
  folderName,
  roleCap,
}: {
  draft: RoutineDraft;
  settings: AgentSettings | undefined;
  agent: PickerAgent | undefined;
  team: TaskTeam | undefined;
  folderName: string;
  roleCap: number | null;
}) {
  const { me, workspace } = useActiveWorkspace();
  const budgets = useQuery({ ...budgetsQuery(workspace.id), staleTime: 60_000, retry: false });
  const mine = budgets.data?.budgets.find((budget) => budget.scope === "person" && budget.person?.userId === me.user.id);
  const perRun = perRunCents(draft, settings?.defaultBudget.maxCostCents ?? null, roleCap);
  const cap = dailyCap(draft, settings?.defaultBudget.maxCostCents ?? null, roleCap);
  const charged: Array<{ key: string; mark: ReactNode; name: string }> = [
    {
      key: "person",
      mark: (
        <Avatar size="2xs" aria-hidden>
          <AvatarFallback>{initials(me.user.name)}</AvatarFallback>
        </Avatar>
      ),
      name: me.user.name,
    },
    ...(draft.action === "task" && team ? [{ key: "team", mark: <TeamFolderSquare team={team} size={16} />, name: team.name }] : []),
    { key: "workspace", mark: <TeamSquare color="indigo" icon={Wallet01Icon} size={16} />, name: workspace.name },
  ];
  return (
    <aside className="hidden w-85 shrink-0 overflow-y-auto border-l border-border xl:block" aria-label="How it runs">
      <div className="flex flex-col gap-3 border-b border-border p-5">
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-sm font-semibold text-foreground">Runs as you</h2>
          <Avatar size="2xs" aria-hidden>
            <AvatarFallback>{initials(me.user.name)}</AvatarFallback>
          </Avatar>
          <span className="text-sm text-foreground">{me.user.name}</span>
        </div>
        <div aria-hidden className="flex gap-2">
          <div className="flex flex-1 flex-col gap-2 rounded-lg border border-dashed border-border-focus p-2.5">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} className="size-3.5" />
              Your access
            </span>
            <span className="flex h-6.5 items-center gap-1.5 rounded-sm border border-border bg-background px-1.5 text-xs font-medium text-foreground">
              {agent ? <AgentLogo agent={{ id: agent.id, logo: agent.logo, kind: agent.kind === "builtin" ? "builtin" : agent.kind }} size={14} builtInMark="sparkle" /> : null}
              <span className="truncate">{agent?.name ?? "Its agent"}</span>
            </span>
          </div>
          <div className="flex w-20 flex-col items-center justify-center gap-1 rounded-lg border border-border bg-muted/50 text-2xs text-muted-foreground">
            <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} className="size-3.5" />
            Not yours
          </div>
        </div>
        <ul className="flex flex-col gap-1.5 text-xs text-foreground">
          <li className="flex items-center gap-2">
            <HugeiconsIcon icon={InboxIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
            Approvals come to your inbox
          </li>
          <li className="flex items-center gap-2">
            <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
            Only you can change what it does
          </li>
        </ul>
      </div>

      <div className="flex flex-col gap-3 border-b border-border p-5">
        <h2 className="text-sm font-semibold text-foreground">Cost cap</h2>
        <p className="flex items-baseline gap-1.5">
          <span className="text-2xl leading-8 font-semibold text-foreground tabular-nums">{cap !== null ? formatCents(cap) : "–"}</span>
          <span className="text-xs text-muted-foreground">a day, at most</span>
        </p>
        <div className="flex items-center gap-1.5 text-xs">
          <span className="rounded-sm border border-border px-1.5 py-0.5 text-foreground">{perRun !== null ? `${formatCents(perRun)} a run` : "Default a run"}</span>
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} aria-hidden className="size-3 text-muted-foreground" />
          <span className="rounded-sm border border-border px-1.5 py-0.5 text-foreground">
            {draft.maxRunsPerDay} {draft.maxRunsPerDay === 1 ? "run" : "runs"} a day
          </span>
        </div>
        <div className="flex items-center gap-2" aria-label={`Each run is charged to ${charged.map((entry) => entry.name).join(", ")}`}>
          <span className="flex h-6 shrink-0 items-center rounded-sm border border-border px-1.5 text-xs text-foreground">One run</span>
          <svg aria-hidden width="20" height={charged.length * 28} viewBox={`0 0 20 ${charged.length * 28}`} fill="none" className="shrink-0 text-border-focus">
            {charged.map((_, index) => {
              const y = index * 28 + 14;
              const mid = (charged.length * 28) / 2;
              return <path key={index} d={`M0 ${mid}H6C8 ${mid} 10 ${mid} 10 ${mid + (y > mid ? 2 : y < mid ? -2 : 0)}V${y + (y > mid ? -2 : y < mid ? 2 : 0)}C10 ${y} 12 ${y} 14 ${y}H20`} stroke="currentColor" strokeWidth="1.25" />;
            })}
          </svg>
          <span className="flex flex-col gap-1">
            {charged.map((entry) => (
              <span key={entry.key} className="flex h-6 items-center gap-1.5 rounded-sm border border-border px-1.5 text-xs text-foreground">
                {entry.mark}
                <span className="truncate">{entry.name}</span>
              </span>
            ))}
          </span>
        </div>
        {mine ? (
          <div className="flex items-center gap-2">
            <span className="flex h-1.5 w-16 overflow-hidden rounded-full bg-accent">
              <span className="h-1.5 rounded-full bg-foreground" style={{ width: `${Math.min(100, Math.round((mine.spentCents / Math.max(1, mine.limitCents + mine.raisedCents)) * 100))}%` }} />
            </span>
            <span className="text-xs text-muted-foreground">
              Your {monthLabel(mine.month).slice(0, 3)} budget · {formatCents(mine.spentCents, { whole: true })} of {formatCents(mine.limitCents + mine.raisedCents, { whole: true })}
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-2.5 p-5">
        <h2 className="text-sm font-semibold text-foreground">Pauses itself when</h2>
        <ul className="flex flex-col gap-2 text-sm text-foreground">
          <li className="flex items-center gap-2">
            <span aria-hidden className="flex w-12 shrink-0 gap-0.5">
              {[0, 1, 2].map((index) => (
                <span key={index} className="flex size-3.5 items-center justify-center rounded-[4px] bg-destructive/12 text-destructive">
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2.5} className="size-2.5" />
                </span>
              ))}
            </span>
            3 failed runs in a row
          </li>
          <li className="flex items-center gap-2">
            <span className="flex w-12 shrink-0 justify-center">
              <HugeiconsIcon icon={Logout03Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
            </span>
            You leave {workspace.name}
          </li>
          <li className="flex items-center gap-2">
            <span className="flex w-12 shrink-0 justify-center">
              <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
            </span>
            You lose access to {folderName}
          </li>
          <li className="flex items-center gap-2">
            <span className="flex w-12 shrink-0 justify-center">
              <HugeiconsIcon icon={Unlink04Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
            </span>
            A plugin it uses is disconnected
          </li>
        </ul>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={InboxIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          You get an inbox item each time
        </p>
      </div>
    </aside>
  );
}
