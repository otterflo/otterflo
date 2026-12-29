import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useMemo, type ReactElement, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Face } from "@otterflo/ui/components/face";
import { Fact } from "@otterflo/ui/components/fact";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Calendar03Icon, Folder01Icon, Link01Icon, UserIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { usePageAbout } from "@/features/chats/beside/about";
import { missingName } from "@/features/empty/missing-name";
import { MissingPage } from "@/features/empty/missing-page";
import { fileTextQuery } from "@/features/files/content";
import { FileTop, type Places } from "@/features/files/editor/file-bar";
import { FileMenu, FileMenuView, type FileMenuEntry } from "@/features/files/editor/file-menu";
import { FilePage } from "@/features/files/editor/file-page";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useCanWrite } from "@/features/files/use-teams";
import { PAGE_HEADER_GROUP, PageHeaderIcon } from "@/features/icons";
import { PersonMenu } from "@/features/people/person-menu";
import { membersQuery } from "@/lib/api/queries";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, namedParam, urlIn } from "@/lib/links";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { PageTop } from "@/shell/page-top";
import { useOpenItem } from "@/shell/use-open-item";
import { errorMessage } from "./api";
import { leftOut } from "./counts";
import { DateMenu } from "./date-menu";
import { formatDay } from "./format";
import { projectBlurb, ProjectFiles, splitFrontMatter } from "./project-files";
import { ProjectProblemBanner } from "./project-problem";
import { ProjectBar } from "./project-progress";
import { projectStatusLabels } from "./projects";
import { projectsQuery, tasksQuery, useUpdateProject } from "./queries";
import { useCanAddTasks, useCanChangeTask } from "./task-files";
import { useTaskLook } from "./task-look";
import type { ProjectSearch, ProjectTab } from "./task-paths";
import { ViewSwitch } from "./tasks-page-head";
import { tasksUi } from "./tasks-ui";
import { TasksView } from "./tasks-view";
import { TitleInput } from "./title-input";
import type { Project, ProjectStatus, TaskSummary, UpdateProjectInput } from "./types";
import { aboutProject } from "./work-about";
import { ProjectIcon, TasksIcon } from "./work-icons";

const TABS = [
  { value: "overview", label: "Overview" },
  { value: "tasks", label: "Tasks" },
  { value: "files", label: "Files" },
] as const;

/**
 * A project: where it is, with Overview, Tasks and Files, then its name and what is known of it in one
 * line. The name, the icon and each fact change in place. Overview is its project.md in the files' editor
 * (features/files/editor/file-page.tsx), Tasks a board or a list, and a file picked in Files opens beside
 * the folder.
 */
export function ProjectPage() {
  const { workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { project: string };
  const projectId = idFromSlug(params.project);
  const projects = useQuery(projectsQuery(workspace.id));
  const project = projects.data?.find((item) => item.id === projectId);
  useCanonicalAddress(project ? at.project(project) : null, project ? params.project === namedParam(project) : true);

  if (project) return <ProjectView project={project} />;
  if (projects.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading the project">
        <PageTop>
          <Skeleton className="h-3 w-48" />
        </PageTop>
        <div className="px-6 pt-5">
          <Skeleton className="mt-1.5 h-6 w-64 max-w-full" />
          <Skeleton className="mt-4 h-4 w-96 max-w-full" />
        </div>
      </div>
    );
  }
  return (
    <>
      <PageTop>
        <Crumbs items={[{ icon: <TasksIcon />, label: "Tasks" }]} />
      </PageTop>
      {projects.isError ? (
        <EmptyState
          as="h1"
          title="Can't show this project"
          note={errorMessage(projects.error)}
          action={
            <Button variant="outline" size="page" loading={projects.isFetching} onClick={() => void projects.refetch()}>
              Try again
            </Button>
          }
        />
      ) : (
        <MissingPage name={missingName(params.project)} />
      )}
    </>
  );
}

function ProjectView({ project }: { project: Project }) {
  const { workspace } = useActiveWorkspace();
  const search = useSearch({ strict: false }) as ProjectSearch;
  const navigate = useNavigate();
  const opener = useOpenItem();
  const tree = useTreeState();
  const session = useWorkspaceStorage();
  const { byId } = useTaskTeams();
  const team = project.teamId ? byId.get(project.teamId) : undefined;
  const tasks = useQuery(tasksQuery(workspace.id, { projectId: project.id }));
  const update = useUpdateProject(workspace.id);
  const tab: ProjectTab = search.tab ?? "overview";
  const view = search.view ?? "board";
  usePageAbout(aboutProject(project), project.nodeId);

  const projectFile = nodeAtPath(tree, `${project.path}/project.md`);
  const brief = useQuery({
    ...fileTextQuery(session?.storage as NonNullable<typeof session>["storage"], workspace.id, projectFile?.id ?? "", projectFile?.version ?? null),
    enabled: Boolean(session && projectFile),
  });
  const parts = useMemo(() => (brief.data ? splitFrontMatter(brief.data.text) : null), [brief.data]);
  const blurb = parts ? projectBlurb(parts.body) : null;

  const folder = nodeAtPath(tree, project.path);
  // Who can write the project's folder can change it: its name, its icon and what is known of it (the server checks too).
  const canWrite = useCanWrite();
  const canEdit = folder ? canWrite(folder.rootId, folder.id) : false;
  const inProgress = (tasks.data ?? []).filter((task) => task.status === "in_progress" || task.status === "in_review").length;
  const look = useTaskLook(workspace.id, "none");
  const canChange = useCanChangeTask();
  const canAdd = useCanAddTasks()(project.teamId ?? undefined);
  const start = { teamId: project.teamId ?? undefined, projectId: project.id };
  const change = (input: UpdateProjectInput) => update.mutate({ projectId: project.id, input });

  const setSearch = (next: ProjectSearch) => void navigate({ ...at.project(project), search: next, replace: true });
  const setTab = (next: ProjectTab, file?: string) => setSearch({ tab: next === "overview" ? undefined : next, view: next === "tasks" ? search.view : undefined, file });

  // Its own items come before those of project.md, which is the project itself in the files: its star, its icon, its name.
  const items: FileMenuEntry[] = folder ? [{ id: "open-folder", label: "Open the folder", icon: Folder01Icon, onSelect: () => opener.openNode(folder.id) }] : [];
  const linkOf = () => urlIn(workspace.slug, at.project(project));
  const menu = projectFile ? (
    <FileMenu node={projectFile} extra={[items]} linkOf={linkOf} />
  ) : (
    <FileMenuView groups={[[...items, { id: "copy-link", label: "Copy link", icon: Link01Icon, onSelect: () => copyLink(linkOf()) }]]} />
  );

  const places: Places = [
    ...(team ? [{ icon: <TeamFolderSquare team={team} size={16} />, label: team.name, render: <Link {...at.team(team)} /> }] : []),
    { icon: <ProjectIcon project={project} />, label: project.name },
  ];
  const tabs = <Segmented label="Show" value={tab} onChange={(next) => setTab(next)} items={TABS} />;
  // On Overview the file's own controls stand at the right: when it was saved, its History and its ···.
  const top = (controls: ReactNode) => (
    <>
      <FileTop
        id={null}
        places={places}
        actions={
          <>
            <span className="contents @max-[480px]/file-bar:hidden">{tabs}</span>
            {controls}
          </>
        }
      />
      <div className={cn("@container/page flex shrink-0 flex-col px-6 pt-5 pb-3.5", PAGE_HEADER_GROUP)}>
        {/* On a phone the bar above has no room for them. */}
        <div className="hidden pb-3 @max-[480px]/page:flex">{tabs}</div>
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
            <span className="flex h-9 shrink-0 items-center">
              <PageHeaderIcon folder iconOnly nodeId={project.nodeId ?? folder?.id} icon={project.icon} canEdit={canEdit} fallback={<ProjectIcon className="size-7" />} />
            </span>
            {/* The project's name is its folder's: a new name renames the folder. */}
            <div className="min-w-0 flex-1 py-0.5">
              <TitleInput title={project.name} label="Project name" maxLength={100} disabled={!canEdit || update.isPending} onSave={(name) => change({ name })} />
            </div>
          </div>
          {canAdd || tab === "tasks" ? (
            <div className="flex min-h-9 items-center gap-2">
              {tab === "tasks" ? <ViewSwitch view={view} onChange={(next) => setSearch({ tab: "tasks", view: next === "board" ? undefined : next })} /> : null}
              {canAdd ? (
                <Button size="page" onClick={() => tasksUi.openQuickCreate(start)}>
                  New task
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        <ProjectFacts project={project} canEdit={canEdit} inProgress={inProgress} onChange={change} people={peopleOf(project, tasks.data ?? [])} />
        {/* Overview shows the whole of project.md, its first paragraph too. */}
        {blurb && tab !== "overview" ? (
          <p dir="auto" className="line-clamp-2 max-w-[760px] pt-2.5 text-sm leading-6 text-muted-foreground">
            {blurb}
          </p>
        ) : null}
        {project.error ? (
          <ProjectProblemBanner project={project} rootId={projectFile?.rootId ?? null} onOpenFile={projectFile ? () => opener.openNode(projectFile.id) : undefined} className="mt-3.5" />
        ) : null}
      </div>
    </>
  );

  return (
    <div className="@container/project flex min-h-0 min-w-0 flex-1 flex-col">
      {tab === "overview" ? (
        <FilePage
          nodeId={projectFile?.id}
          bar={top}
          menu={{ extra: [items], linkOf }}
          missing={<p className="px-6 pt-5 text-sm text-muted-foreground">There's no project.md in {project.path}.</p>}
        />
      ) : (
        top(menu)
      )}
      {tab === "files" ? (
        <ProjectFiles project={project} tasks={tasks.data ?? []} selectedId={search.file ?? projectFile?.id ?? null} onSelect={(nodeId) => setTab("files", nodeId)} />
      ) : tab === "tasks" ? (
        <TasksView
          tasks={tasks.data}
          error={tasks.error}
          onRetry={() => void tasks.refetch()}
          view={view}
          look={look}
          cut={leftOut(tasks.data ?? [])}
          canChange={canChange}
          onAdd={canAdd ? (status) => tasksUi.openQuickCreate({ ...start, status }) : undefined}
          scopeName={project.name}
          filtered={false}
          onClearFilters={() => undefined}
        />
      ) : null}
    </div>
  );
}

const copyLink = (link: string) =>
  void navigator.clipboard.writeText(link).then(
    () => toast.success("Link copied"),
    () => toast.error("Couldn't copy the link"),
  );

/** Who is on it: its lead, then whoever has a task in it. */
function peopleOf(project: Project, tasks: readonly TaskSummary[]): { id: string; name: string }[] {
  const people = new Map<string, string>();
  for (const { assignee } of tasks) if (assignee?.type === "user" && assignee.id !== project.lead?.id) people.set(assignee.id, assignee.name);
  return [...people].map(([id, name]) => ({ id, name }));
}

const CHIPS: Partial<Record<ProjectStatus, "blue" | "green">> = { in_progress: "blue", completed: "green" };

/** Faces shown of the people on it. The rest is a number that says who. */
const FACES = 3;

/** What is known of a project, in one line: how it stands, who leads it, until when, how much is done and who else is on it. */
function ProjectFacts({
  project,
  canEdit,
  inProgress,
  onChange,
  people,
}: {
  project: Project;
  canEdit: boolean;
  inProgress: number;
  onChange: (input: UpdateProjectInput) => void;
  people: readonly { id: string; name: string }[];
}) {
  const { workspace } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspace.id));
  const pictureOf = (id: string) => members.data?.find(({ userId }) => userId === id)?.image ?? null;
  const { status, lead, targetDate, progress } = project;

  const words = status ? projectStatusLabels[status] : "No status";
  const statusFact = (
    <Fact chip={(status && CHIPS[status]) || "gray"} still={!canEdit} aria-label={`Status: ${words}`}>
      {words}
    </Fact>
  );
  const leadFact = (
    <Fact still={!canEdit} tone={lead ? "default" : "quiet"} icon={lead ? <Face name={lead.name} picture={pictureOf(lead.id)} size={20} /> : UserIcon} iconSize={lead ? 20 : 15} aria-label={lead ? `Lead: ${lead.name}` : undefined}>
      {lead ? `${lead.name} leads` : "Add a lead"}
    </Fact>
  );
  const day = targetDate ? formatDay(targetDate) : null;
  const targetFact = (
    <Fact still={!canEdit} tone={day ? "default" : "quiet"} icon={Calendar03Icon} aria-label={day ? `Target ${day}` : undefined}>
      {day ? `Target ${day}` : "Add a target date"}
    </Fact>
  );

  return (
    <div data-slot="project-facts" className="flex flex-wrap items-center gap-x-[18px] gap-y-1 pt-2">
      {canEdit ? <StatusMenu value={status} onPick={(status) => onChange({ status })} trigger={statusFact} /> : statusFact}
      {canEdit ? <PersonMenu value={lead} noOne="No lead" label="Lead" onPick={(who) => onChange({ lead: who?.id ?? null })} trigger={leadFact} /> : lead ? leadFact : null}
      {canEdit ? <DateMenu value={targetDate} onPick={(targetDate) => onChange({ targetDate })} label="Target date" trigger={targetFact} /> : day ? targetFact : null}
      <span className="flex min-h-6 items-center gap-2 text-sm text-foreground tabular-nums">
        <ProjectBar done={progress.done} total={progress.total} inProgress={inProgress} />
        {progress.total > 0 ? `${progress.done} of ${progress.total} done` : <span className="text-muted-foreground">No tasks yet</span>}
      </span>
      {people.length > 0 ? (
        <span role="group" aria-label="People on this project" className="flex items-center gap-1">
          {people.slice(0, FACES).map(({ id, name }) => (
            <Tooltip key={id}>
              <TooltipTrigger render={<span className="flex" />}>
                <Face name={name} picture={pictureOf(id)} size={20} />
                <span className="sr-only">{name}</span>
              </TooltipTrigger>
              <TooltipContent>{name}</TooltipContent>
            </Tooltip>
          ))}
          {people.length > FACES ? (
            <span
              className="text-xs text-muted-foreground"
              title={people
                .slice(FACES)
                .map(({ name }) => name)
                .join(", ")}
            >
              +{people.length - FACES}
            </span>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

function StatusMenu({ value, onPick, trigger }: { value: ProjectStatus | null; onPick: (status: ProjectStatus) => void; trigger: ReactElement }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align="start" className="w-44">
        <DropdownMenuRadioGroup value={value ?? ""} onValueChange={(next) => next !== value && onPick(next as ProjectStatus)}>
          {(Object.keys(projectStatusLabels) as ProjectStatus[]).map((status) => (
            <DropdownMenuRadioItem key={status} value={status} closeOnClick>
              {projectStatusLabels[status]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
