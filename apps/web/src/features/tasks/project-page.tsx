import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Input } from "@otterflo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { ProjectProgress } from "@otterflo/ui/components/project-header";
import { PropertyPill, TaskAssigneePill, TaskDuePill } from "@otterflo/ui/components/property-pill";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ProjectIcon } from "./work-icons";
import { Calendar03Icon, Folder01Icon, HugeiconsIcon, Link01Icon, MoreHorizontalIcon, UserIcon } from "@otterflo/ui/lib/icons";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, namedParam, urlIn } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, descendantIds, nodeAtPath } from "@/lib/tree/tree-state";
import { fileTextQuery } from "@/features/files/content";
import { filesStore } from "@/features/files/files-store";
import { Markdown } from "@/lib/markdown";
import { errorMessage } from "./api";
import { formatDay } from "./format";
import { ListView } from "./list-view";
import { bodyAfterBlurb, projectBlurb, ProjectFiles, splitFrontMatter } from "./project-files";
import { ProjectProblemBanner } from "./project-problem";
import { projectsQuery, tasksQuery, useUpdateProject } from "./queries";
import { Breadcrumb, EmptyState, PageHeader, PersonMark, useTaskTeams } from "./task-bits";
import type { ProjectSearch, ProjectTab } from "./task-paths";
import { NewTaskButton } from "./team-tasks-page";
import { tasksUi } from "./tasks-ui";
import type { Project, ProjectStatus } from "./types";

const projectStatusLabels: Record<ProjectStatus, string> = {
  backlog: "Backlog",
  planned: "Planned",
  in_progress: "In progress",
  paused: "Paused",
  completed: "Completed",
  canceled: "Canceled",
};

/** A project (W15): its header with lead, target and progress, then Overview, Tasks and Files. */
export function ProjectPage() {
  const { workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { project: string };
  const projectId = idFromSlug(params.project);
  const projects = useQuery(projectsQuery(workspace.id));
  const project = projects.data?.find((item) => item.id === projectId);
  useCanonicalAddress(project ? at.project(project) : null, project ? params.project === namedParam(project) : true);

  if (projects.isPending) {
    return (
      <div className="flex flex-col gap-3 px-6 pt-16" aria-busy="true">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-3 w-80" />
      </div>
    );
  }
  if (!project) {
    return (
      <EmptyState
        icon={<ProjectIcon className="size-[18px]" />}
        title="This project isn't here"
        note={projects.isError ? errorMessage(projects.error) : "It may have been renamed into another team, or you aren't in its team."}
      />
    );
  }
  return <ProjectView project={project} />;
}

function ProjectView({ project }: { project: Project }) {
  const { workspace } = useActiveWorkspace();
  const search = useSearch({ strict: false }) as ProjectSearch;
  const navigate = useNavigate();
  const tree = useTreeState();
  const session = useWorkspaceStorage();
  const { byId } = useTaskTeams();
  const team = project.teamId ? byId.get(project.teamId) : undefined;
  const tasks = useQuery(tasksQuery(workspace.id, { projectId: project.id }));
  const projects = useQuery(projectsQuery(workspace.id));
  const update = useUpdateProject(workspace.id);
  const tab: ProjectTab = search.tab ?? "overview";

  const projectFile = nodeAtPath(tree, `${project.path}/project.md`);
  const brief = useQuery({
    ...fileTextQuery(session?.storage as NonNullable<typeof session>["storage"], workspace.id, projectFile?.id ?? "", projectFile?.version ?? null),
    enabled: Boolean(session && projectFile),
  });
  const parts = useMemo(() => (brief.data ? splitFrontMatter(brief.data.text) : null), [brief.data]);
  const blurb = parts ? projectBlurb(parts.body) : null;

  const folder = nodeAtPath(tree, project.path);
  const fileCount = useMemo(
    () => (folder ? descendantIds(tree, folder.id).filter((id) => tree.nodes.get(id)?.kind === "file").length : null),
    [tree, folder],
  );
  const inProgress = (tasks.data ?? []).filter((task) => task.status === "in_progress" || task.status === "in_review").length;
  const taskCount = (tasks.data ?? []).filter((task) => task.status !== "canceled").length;
  const people = useMemo(() => {
    const names = new Map<string, string>();
    if (project.lead) names.set(project.lead.id, project.lead.name);
    for (const task of tasks.data ?? []) if (task.assignee?.type === "user") names.set(task.assignee.id, task.assignee.name);
    return [...names.values()];
  }, [project.lead, tasks.data]);
  const projectsById = useMemo(() => new Map((projects.data ?? []).map((item) => [item.id, item])), [projects.data]);

  const setTab = (next: ProjectTab, file?: string) =>
    void navigate({ ...at.project(project), search: { tab: next === "overview" ? undefined : next, file }, replace: true });

  const openInFiles = (nodeId: string, kind: "file" | "folder") => {
    const store = filesStore(workspace.id);
    const reveal = ancestorsOf(tree, nodeId).map((ancestor) => ancestor.id);
    if (kind === "file") {
      store.openFile(nodeId, { reveal });
      void navigate(at.file(tree.nodes.get(nodeId) ?? { id: nodeId }));
    } else {
      store.expand([...reveal, nodeId]);
      store.select(nodeId);
      void navigate(at.home());
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <>
            {people.length > 0 ? (
              <div className="flex items-center gap-1 pr-1" aria-label="People on this project">
                {people.slice(0, 3).map((name) => (
                  <Tooltip key={name}>
                    <TooltipTrigger render={<span />}>
                      <PersonMark name={name} size={22} />
                    </TooltipTrigger>
                    <TooltipContent>{name}</TooltipContent>
                  </Tooltip>
                ))}
                {people.length > 3 ? <span className="text-xs text-muted-foreground">+{people.length - 3}</span> : null}
              </div>
            ) : null}
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More" />} />}>
                  <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
                </TooltipTrigger>
                <TooltipContent>More</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Status</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={project.status ?? "planned"}
                    onValueChange={(value) => update.mutate({ projectId: project.id, input: { status: value as ProjectStatus } })}
                  >
                    {(Object.keys(projectStatusLabels) as ProjectStatus[]).map((status) => (
                      <DropdownMenuRadioItem key={status} value={status}>
                        {projectStatusLabels[status]}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                {folder ? (
                  <DropdownMenuItem onClick={() => openInFiles(folder.id, "folder")}>
                    <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} />
                    Open the folder
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(urlIn(workspace.slug, at.project(project)))
                      .then(() => toast.success("Link copied"))
                      .catch(() => toast.error("Couldn't copy the link"));
                  }}
                >
                  <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
                  Copy link
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <NewTaskButton defaults={{ teamId: project.teamId ?? undefined, projectId: project.id }} />
          </>
        }
      >
        <Breadcrumb
          team={team}
          crumbs={[
            { label: team?.name ?? "Team", ...(project.teamId ? at.team(team ?? { id: project.teamId }) : {}) },
            { label: "Projects", ...(project.teamId ? at.teamProjects(team ?? { id: project.teamId }) : {}) },
            { label: project.name },
          ]}
        />
      </PageHeader>

      <div className="flex shrink-0 flex-col gap-3 border-b border-border px-6 pt-5">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl leading-7 font-semibold tracking-[-0.01em] text-foreground">{project.name}</h1>
          {blurb ? <p className="text-sm text-muted-foreground">{blurb}</p> : null}
        </div>
        {project.error ? (
          <ProjectProblemBanner
            project={project}
            rootId={projectFile?.rootId ?? null}
            onOpenFile={projectFile ? () => openInFiles(projectFile.id, "file") : undefined}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          <LeadMenu project={project} onPick={(lead) => update.mutate({ projectId: project.id, input: { lead } })} />
          <TargetMenu project={project} onPick={(targetDate) => update.mutate({ projectId: project.id, input: { targetDate } })} />
          <ProjectProgress
            className="pl-3 [&_[role=progressbar]]:w-[200px]"
            done={project.progress.done}
            total={project.progress.total}
            inProgress={inProgress}
          />
        </div>
        <Tabs value={tab} onValueChange={(value) => setTab(value as ProjectTab)}>
          <TabsList variant="line" className="h-9 border-b-0 group-data-horizontal/tabs:h-9 group-data-horizontal/tabs:border-b-0">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="tasks">
              Tasks {tasks.data ? <span className="text-xs font-normal text-muted-foreground">{taskCount}</span> : null}
            </TabsTrigger>
            <TabsTrigger value="files">
              Files {fileCount !== null ? <span className="text-xs font-normal text-muted-foreground">{fileCount}</span> : null}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {tab === "files" ? (
        <ProjectFiles
          project={project}
          tasks={tasks.data ?? []}
          selectedId={search.file ?? projectFile?.id ?? null}
          onSelect={(nodeId) => setTab("files", nodeId)}
        />
      ) : tab === "tasks" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {tasks.isError ? (
            <EmptyState title="Can't show the tasks" note={errorMessage(tasks.error)} />
          ) : (tasks.data?.length ?? 0) === 0 && !tasks.isPending ? (
            <EmptyState
              title="No tasks yet"
              note="Tasks you add here are files in the project's tasks folder."
              action={
                <Button size="sm" variant="outline" onClick={() => tasksUi.openQuickCreate({ teamId: project.teamId ?? undefined, projectId: project.id })}>
                  New task
                </Button>
              }
            />
          ) : (
            <ListView
              tasks={tasks.data ?? []}
              projects={projectsById}
              loading={tasks.isPending}
              lane="none"
              scopeName={project.name}
              onAdd={(status) => tasksUi.openQuickCreate({ teamId: project.teamId ?? undefined, projectId: project.id, status })}
            />
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex max-w-[680px] flex-col gap-4 px-6 pt-5 pb-10">
            {!projectFile ? (
              <p className="text-sm text-muted-foreground">There's no project.md in {project.path}.</p>
            ) : brief.isPending ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-3 w-72" />
                <Skeleton className="h-3 w-64" />
              </div>
            ) : parts && parts.body.trim() ? (
              <Markdown text={bodyAfterBlurb(parts.body)} className="max-w-[600px]" />
            ) : (
              <p className="text-sm text-muted-foreground">Say what this project is for, what done means and what agents should know, in project.md.</p>
            )}
            {projectFile ? (
              <div>
                <Button size="sm" variant="outline" onClick={() => openInFiles(projectFile.id, "file")}>
                  Edit project.md
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function LeadMenu({ project, onPick }: { project: Project; onPick: (lead: string | null) => void }) {
  const { workspace } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspace.id));
  const value = project.lead?.id ?? "none";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          project.lead ? (
            <TaskAssigneePill assignee={{ type: "user", id: project.lead.id, name: project.lead.name }} aria-label={`Lead: ${project.lead.name}`} />
          ) : (
            <PropertyPill tone="empty" icon={<HugeiconsIcon icon={UserIcon} strokeWidth={1.75} aria-hidden />}>
              Lead
            </PropertyPill>
          )
        }
      />
      <DropdownMenuContent className="max-h-72 w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Lead</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={value} onValueChange={(next) => next !== value && onPick(next === "none" ? null : String(next))}>
            {(members.data ?? []).map((member) => (
              <DropdownMenuRadioItem key={member.userId} value={member.userId}>
                <PersonMark name={member.name} />
                <span className="truncate">{member.name}</span>
              </DropdownMenuRadioItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuRadioItem value="none">No lead</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TargetMenu({ project, onPick }: { project: Project; onPick: (date: string | null) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          project.targetDate ? (
            <TaskDuePill due={formatDay(project.targetDate)} aria-label={`Target ${formatDay(project.targetDate)}`} />
          ) : (
            <PropertyPill tone="empty" icon={<HugeiconsIcon icon={Calendar03Icon} strokeWidth={1.75} aria-hidden />}>
              Target date
            </PropertyPill>
          )
        }
      />
      <PopoverContent align="start" className="w-56 gap-1 p-1.5">
        <span className="px-1 text-xs font-medium text-muted-foreground">Target date</span>
        <Input
          type="date"
          aria-label="Target date"
          defaultValue={project.targetDate ?? ""}
          onChange={(event) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) {
              setOpen(false);
              onPick(event.target.value);
            }
          }}
        />
        {project.targetDate ? (
          <Button
            size="sm"
            variant="ghost"
            className="justify-start"
            onClick={() => {
              setOpen(false);
              onPick(null);
            }}
          >
            Clear the date
          </Button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
