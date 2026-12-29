import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { PageBody } from "@otterflo/ui/components/page-body";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Textarea } from "@otterflo/ui/components/textarea";
import { composing } from "@otterflo/ui/lib/composing";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { useNow } from "@/lib/use-now";
import { usePageAbout } from "@/features/chats/beside/about";
import { useNewChatUntouched } from "@/features/chats/beside/new-chat";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { firstName } from "@/features/chats/format";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { modeAllowed, runModeLabels } from "@/features/tasks/picker-state";
import { projectsQuery } from "@/features/tasks/queries";
import { formatCents } from "@/features/spend/money";
import { PageTop } from "@/shell/page-top";
import { errorText, routinesApi, useStoreRoutine } from "./api";
import { meanwhileWords } from "./change-words";
import { localTimeZone } from "./cron";
import { Problem } from "./editor-parts";
import { FolderPicker, type FolderChoice } from "./folder-picker";
import { createInput, draftFromTemplate, draftProblems, emptyDraft, LIMITS, overRoleCap, updateInput, type DraftField, type RoutineDraft } from "./form";
import { AgentRows } from "./form-agent";
import { WhatItCosts } from "./form-cost";
import { FormPart, PageWords, TITLE_LETTERS } from "./form-fields";
import { EachRun, LimitRows } from "./form-runs";
import { lanesPatch } from "./lanes";
import { CheckerEditor, LanesEditor } from "./lanes-editor";
import type { NewRoutineSearch } from "./paths";
import { useFolderNode } from "./pointing";
import { draftFromProposal, findTeam, readProposal } from "./proposal";
import { ALL_ROUTINES, RoutineNotHere, useRoutineHere } from "./routine-here";
import { proposalStore, shownSecrets } from "./secret-store";
import { TriggersField } from "./triggers-field";
import type { Routine } from "./types";
import { useAgentChoices } from "./use-agent-choices";
import { useRoutineChanges } from "./use-routine-changes";
import { useRoutineDraft } from "./use-routine-draft";
import { useRoutineTarget } from "./use-routines";
import { ChangedMeanwhile, useSaveRoutine } from "./use-save-routine";
import { useStartFolder } from "./use-start-folder";

/*
 * Everything there is to say about a routine: for a new one, and behind "All settings" for one that is
 * there. Its name, what it does and what starts it are changed on its own page as well. Only its owner
 * changes a routine.
 */

/** The settings of a routine that isn't made yet: empty, as a template has them, or as an agent proposed it. */
export function NewRoutineForm() {
  const search = useSearch({ strict: false }) as NewRoutineSearch;
  const { workspace } = useActiveWorkspace();
  const { teams, byId } = useTaskTeams();
  const projects = useQuery(projectsQuery(workspace.id)).data;
  const { isReady, teamId, project } = useStartFolder(search);
  const begin = `${search.proposal ?? ""} ${search.template ?? ""}`;

  const start = useMemo(() => {
    if (!isReady) return null;
    const zone = localTimeZone();
    const base = emptyDraft({ teamId, projectId: project?.id ?? null, timeZone: zone });
    const proposal = search.proposal ? readProposal(proposalStore.get(search.proposal)) : null;
    if (proposal) {
      const team = findTeam(teams, proposal.team);
      const named = team && proposal.project ? projects?.find((item) => item.teamId === team.id && item.name.toLowerCase() === proposal.project!.toLowerCase()) : undefined;
      return draftFromProposal(proposal, { teamId: team?.id ?? base.teamId, projectId: named?.id ?? null }, zone);
    }
    return search.template && search.template !== "blank" ? draftFromTemplate(search.template, base, byId.get(base.teamId ?? "")?.name ?? "General") : base;
    // What it starts from is read once. Another folder in the side panel doesn't take away what was written.
  }, [isReady, begin]);

  return start ? <RoutineForm key={begin} routine={null} start={start} /> : <FormSkeleton />;
}

export function EditRoutinePage() {
  const here = useRoutineHere();
  const { routine } = here;
  if (routine?.canEdit) return <RoutineForm key={here.id} routine={routine} />;
  if (!routine) return !here.isGone && here.read.isPending ? <FormSkeleton /> : <RoutineNotHere here={here} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PageTop>
        <Crumbs items={[ALL_ROUTINES, { label: routine.name, render: <Link {...at.routine(routine)} /> }, { label: "All settings" }]} />
      </PageTop>
      <EmptyState
        as="h1"
        title={`Only ${firstName(routine.owner.name)} can change this`}
        note={routine.canManage ? "It works for its owner. You can pause it, delete it, or take it over on its page." : "It works for its owner."}
        action={
          <Button size="page" nativeButton={false} render={<Link {...at.routine(routine)} />}>
            Back to {routine.name}
          </Button>
        }
      />
    </div>
  );
}

function FormSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" aria-busy="true" aria-label="Loading the settings">
      <PageTop>
        <Skeleton className="h-3.5 w-48" />
      </PageTop>
      <PageBody className="gap-8">
        <Skeleton className="h-8 w-72 max-w-full" />
        <Skeleton className="h-40 w-full rounded-xl" />
        <Skeleton className="h-28 w-full rounded-xl" />
      </PageBody>
    </div>
  );
}

/** What the server says about one of the fields. */
interface Refusal {
  field: "budget" | "mode" | null;
  message: string;
}

const toAnotherPage = ({ current, next }: { current: { pathname: string }; next: { pathname: string } }) => current.pathname !== next.pathname;

function RoutineForm({ routine, start }: { routine: Routine | null; /** For a new one. */ start?: RoutineDraft }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as NewRoutineSearch;
  const { teams, byId } = useTaskTeams();
  const projects = useQuery(projectsQuery(workspace.id)).data;
  const editing = useRoutineDraft(routine, start);
  const { draft, onTopOf } = editing;
  const choices = useAgentChoices(editing, routine);
  const { settings, withPlace } = choices;
  const node = useFolderNode(routine);
  usePageAbout(routine && { kind: "routine", id: routine.id, label: routine.name, placeholder: "Ask for a change to this routine" }, node ?? (draft.teamId ? byId.get(draft.teamId)?.rootId : undefined));

  /** How often they tried to save it while something was wrong. */
  const [tries, setTries] = useState(0);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const instructions = useRef<HTMLTextAreaElement>(null);
  const isHere = useIsHere();
  const change = (patch: Partial<RoutineDraft>) => {
    setRefusal(null);
    editing.change(patch);
  };

  const store = useStoreRoutine(workspace.id);
  const create = useMutation({ mutationFn: () => routinesApi.create(workspace.id, createInput(withPlace(draft))), onSuccess: store });
  const save = useSaveRoutine(routine?.id ?? "");
  const isSaving = create.isPending || save.isPending;
  const leaving = useBlocker({ shouldBlockFn: toAnotherPage, disabled: !editing.isUnsaved || isSaving, enableBeforeUnload: editing.isUnsaved, withResolver: true });

  const roleCap = settings?.runBudgetCaps?.[workspace.role] ?? null;
  const usualCents = settings?.defaultBudget.maxCostCents ?? null;
  const most = settings?.maxRunMode ?? "full_access";
  const problems = draftProblems(draft);
  const modeProblem = modeAllowed(draft.mode, most) ? undefined : `${workspace.name} allows up to ${runModeLabels[most]}.`;
  const budgetProblem = overRoleCap(draft, roleCap) ? `Your role may give a run ${formatCents(roleCap ?? 0)} at most.` : undefined;
  const isWrong = problems.length > 0 || Boolean(modeProblem ?? budgetProblem);
  const shown = tries > 0 ? problems : [];
  const problem = (field: DraftField) => shown.find((each) => each.field === field && !each.triggerKey && !each.laneKey)?.message;
  const refused = (field: Refusal["field"]) => (refusal?.field === field ? refusal.message : undefined);

  useEffect(() => {
    if (tries || refusal) showFirstProblem(area.current);
  }, [tries, refusal]);

  // A new routine takes the place of a new chat beside it with its own. One somebody writes in stays.
  const target = useRoutineTarget();
  const { chat } = useChatBeside();
  const isFree = useNewChatUntouched(workspace.id) && chat === NEW_CHAT;
  const filter = search.team ? { team: search.team } : {};
  const back = () => void navigate({ ...(routine ? at.routine(routine) : at.routines()), search: filter });
  const submit = async () => {
    if (isSaving) return;
    if (isWrong) return setTries(tries + 1);
    setRefusal(null);
    try {
      const saved = routine ? await save.mutateAsync((now) => updateInput(withPlace(onTopOf(now)), now)) : await create.mutateAsync();
      // It is shown once, on the routine's page, also when that opens later.
      if (saved.webhookSecret) shownSecrets.put(saved.id, saved.webhookSecret);
      if (isHere()) void navigate({ ...(!routine && isFree ? target(saved) : { ...at.routine(saved), search: filter }), ignoreBlocker: true });
    } catch (error) {
      // What they changed is known by now, and the note under the words says so.
      if (!(error instanceof ChangedMeanwhile)) setRefusal(refusalOf(error));
    }
  };

  const team = draft.teamId ? byId.get(draft.teamId) : undefined;
  const project = draft.projectId ? projects?.find(({ id }) => id === draft.projectId) : undefined;
  const folder = project?.name ?? team?.name ?? "this folder";
  const crumbs = routine
    ? [
        byId.has(routine.folder.teamId)
          ? { icon: <TeamFolderSquare team={byId.get(routine.folder.teamId)} size={16} />, label: byId.get(routine.folder.teamId)!.name, render: <Link {...at.routines()} search={{ team: routine.folder.teamId }} /> }
          : ALL_ROUTINES,
        { icon: <ColorIcon name="routines" />, label: routine.name, render: <Link {...at.routine(routine)} search={filter} /> },
        { label: "All settings" },
      ]
    : [ALL_ROUTINES, { label: "New routine" }];

  return (
    <ShortcutScope page className="flex min-h-0 flex-1 flex-col bg-background">
      <PageTop
        actions={
          <>
            <Button variant="ghost" shortcut="escape" disabled={isSaving} onClick={back}>
              Cancel
            </Button>
            <Button shortcut="mod+enter" loading={isSaving} onClick={() => void submit()}>
              {routine ? "Save" : "Create routine"}
            </Button>
          </>
        }
      >
        <Crumbs items={crumbs} />
      </PageTop>
      <PageBody ref={area} className="gap-8">
        {refused(null) ? (
          <p role="alert" className="rounded-xl bg-destructive/6 px-3.5 py-2.5 text-sm text-destructive">
            {routine ? "Not saved: " : "Not created: "}
            {refused(null)}
          </p>
        ) : null}
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="sr-only">{routine ? `All settings of ${routine.name}` : "New routine"}</h1>
          <PageWords
            aria-label="Name"
            autoFocus={!routine}
            value={draft.name}
            maxLength={LIMITS.name}
            placeholder="Name it, such as Morning brief"
            aria-invalid={Boolean(problem("name")) || undefined}
            onChange={(name) => change({ name })}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.metaKey || event.ctrlKey || composing(event.nativeEvent)) return;
              event.preventDefault();
              instructions.current?.focus();
            }}
            className={TITLE_LETTERS}
          />
          <Problem>{problem("name")}</Problem>
          <PageWords aria-label="Description" value={draft.description} maxLength={LIMITS.description} placeholder="Add a description" onChange={(description) => change({ description })} className="text-sm text-muted-foreground focus-visible:text-foreground" />
          <div className="flex min-w-0 items-center gap-2 pt-1 text-sm text-muted-foreground">
            In
            <FolderPicker label="Folder" chosen={draft.projectId ?? draft.teamId} choices={folderChoices(teams, projects)} isWrong={Boolean(problem("folder"))} onPick={(id) => change(placeOfFolder(id, projects))} />
          </div>
          <Problem>{problem("folder")}</Problem>
        </div>

        <FormPart title="Instructions">
          <Textarea
            ref={instructions}
            aria-label="Instructions"
            value={draft.instruction}
            maxLength={LIMITS.instruction}
            placeholder="What should it do each time? It works as you, with what you can open."
            aria-invalid={Boolean(problem("instruction")) || undefined}
            onChange={(event) => change({ instruction: event.target.value })}
            className="min-h-32 px-3.5 py-2.5 text-md leading-[26px]"
          />
          <Problem>{problem("instruction")}</Problem>
          {routine && editing.meanwhile ? <ChangedInstructions routine={routine} what={editing.meanwhile} /> : null}
          {draft.instruction.length > LIMITS.instruction * 0.9 ? (
            <p className="text-sm text-muted-foreground tabular-nums">
              {draft.instruction.length.toLocaleString("en-US")} of {LIMITS.instruction.toLocaleString("en-US")} characters
            </p>
          ) : null}
        </FormPart>

        <FormPart title="When it runs" note={draft.triggers.length > 1 ? "Any one of these starts it" : undefined}>
          <TriggersField
            triggers={draft.triggers}
            folder={draft.teamId ? { teamId: draft.teamId, projectId: draft.projectId, name: folder } : null}
            action={draft.action}
            tried={tries > 0}
            problem={problem("triggers")}
            onChange={(triggers) => change({ triggers })}
          />
        </FormPart>

        <FormPart title="Each run">
          <EachRun draft={draft} folder={team?.name ?? "its folder"} problem={problem("taskTitle") ?? problem("taskDescription")} onChange={change} />
        </FormPart>

        <FormPart title="Lanes" note="Optional">
          <LanesEditor lanes={draft.lanes} teams={teams} problems={shown.filter(({ field }) => field === "lanes")} onChange={(lanes) => change(lanesPatch(draft, lanes))} />
        </FormPart>

        {draft.action === "task" || draft.keeper.userId ? (
          <FormPart title="Who checks it" note="Optional">
            <CheckerEditor keeper={draft.keeper} lanes={draft.lanes} problem={problem("keeper")} onChange={(keeper) => change({ keeper })} />
          </FormPart>
        ) : null}

        <FormPart title="Agent">
          <AgentRows draft={draft} routine={routine} choices={choices} onChange={change} />
        </FormPart>

        <FormPart title="Limits">
          <LimitRows
            draft={draft}
            routine={routine}
            most={most}
            usualCents={usualCents}
            problems={{ mode: refused("mode") ?? modeProblem, budget: refused("budget") ?? problem("budget") ?? budgetProblem, maxRunsPerDay: problem("maxRunsPerDay") }}
            onChange={change}
          />
        </FormPart>

        <FormPart title="What to expect">
          <WhatItCosts draft={draft} team={team?.name ?? "its folder"} folder={folder} usualCents={usualCents} roleCapCents={roleCap} />
        </FormPart>
      </PageBody>
      <LeaveUnsaved open={leaving.status === "blocked"} onStay={() => leaving.reset?.()} onLeave={() => leaving.proceed?.()} />
    </ShortcutScope>
  );
}

/** Whether this page is still the one on the screen: a save can take longer than the person stays. */
function useIsHere(): () => boolean {
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  return () => here.current;
}

/** The team folders, each with its open projects under it. */
function folderChoices(teams: ReturnType<typeof useTaskTeams>["teams"], projects: readonly { id: string; name: string; teamId: string | null; status?: string | null }[] = []): FolderChoice[] {
  const open = projects.filter(({ status }) => status !== "completed" && status !== "canceled");
  return teams.flatMap((team) => [
    { id: team.id, name: team.name, icon: <TeamFolderSquare team={team} size={16} /> },
    ...open.filter(({ teamId }) => teamId === team.id).map(({ id, name }) => ({ id, name, icon: <ColorIcon name="project" />, note: team.name })),
  ]);
}

/** Picked by its own id: a project's folder is in its team's. */
function placeOfFolder(id: string, projects: readonly { id: string; teamId: string | null }[] = []): Pick<RoutineDraft, "teamId" | "projectId"> {
  const project = projects.find((each) => each.id === id);
  return project?.teamId ? { teamId: project.teamId, projectId: project.id } : { teamId: id, projectId: null };
}

function refusalOf(error: unknown): Refusal {
  const message = errorText(error);
  if (isApiError(error, "run_budget_over_cap")) return { field: "budget", message };
  return { field: isApiError(error) && error.status === 403 && /mode/i.test(message) ? "mode" : null, message };
}

/** Brings the first thing that is wrong into view, with the cursor in it where it is a field. */
function showFirstProblem(area: HTMLElement | null) {
  const wrong = area?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]');
  if (wrong?.matches("input, textarea, button")) wrong.focus({ preventScroll: true });
  wrong?.scrollIntoView({ block: "center" });
}

/** Somebody changed the instructions while the person writes in them. */
function ChangedInstructions({ routine, what }: { routine: Routine; what: "other lines" | "same lines" }) {
  const now = useNow(60_000);
  const last = useRoutineChanges(routine).changes?.find(({ after }) => after?.instruction !== undefined);
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {meanwhileWords(what, last, now)}
    </p>
  );
}

function LeaveUnsaved({ open, onStay, onLeave }: { open: boolean; onStay: () => void; onLeave: () => void }): ReactNode {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onStay()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
          <AlertDialogDescription>What you changed here is gone then.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onLeave}>
            Leave without saving
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
