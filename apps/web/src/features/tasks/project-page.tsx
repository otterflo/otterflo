import { useQuery } from "@tanstack/react-query";
import { PAGE_HEADER_GROUP, PageHeaderIcon } from "@/features/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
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
import { PropertyPill } from "@otterflo/ui/components/property-pill";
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
import { descendantIds, nodeAtPath } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { fileTextQuery } from "@/features/files/content";
import { FilePage } from "@/features/files/editor/file-page";
import { TitleInput } from "@/features/files/editor/task-file-body";
import { useCanWrite } from "@/features/files/use-teams";
import { errorMessage } from "./api";
import { formatDay } from "./format";
import { ListView } from "./list-view";
import { projectBlurb, ProjectFiles, splitFrontMatter } from "./project-files";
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

/**
 * A project (W15): its header with icon, name, lead, target and progress, then Overview, Tasks and
 * Files. The name and the icon change in place; Overview is its project.md in Home's editor
 * (features/files/editor/file-page.tsx), and a file picked in Files opens in the same editor.
 */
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
        note={projects.isError ? errorMessage(projects.error) : "It may have moved to a different team folder, or you may have lost access."}
      />
    );
  }
  return <ProjectView project={project} />;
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
  // Who can write the project's folder can rename it and change its icon (the server checks too).
  const canWrite = useCanWrite();
  const canEdit = folder ? canWrite(folder.rootId, folder.id) : false;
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

  // Where a file or a folder opens from Tasks (shell/open-item.ts): in Files, a design in Design.
  const openInFiles = (nodeId: string) => opener.openNode(nodeId);

  // Overview, Tasks and Files; on Overview, project.md's controls at the right (FilePage's bar).
  const tabsRow = (controls: ReactNode) => (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 pt-3 @lg/project:px-6">
      <Tabs value={tab} onValueChange={(value) => setTab(value as ProjectTab)} className="min-w-0 flex-1 basis-60">
        <TabsList variant="line" className="h-9 gap-4 border-b-0 group-data-horizontal/tabs:h-9 group-data-horizontal/tabs:border-b-0 @lg/project:gap-6">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="tasks">
            Tasks {tasks.data ? <span className="text-xs font-normal text-muted-foreground">{taskCount}</span> : null}
          </TabsTrigger>
          <TabsTrigger value="files">
            Files {fileCount !== null ? <span className="text-xs font-normal text-muted-foreground">{fileCount}</span> : null}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {controls}
    </div>
  );

  return (
    <div className="@container/project flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader
        actions={
          <>
            {people.length > 0 ? (
              <div className="flex items-center gap-1 pr-1 @max-md/task-bar:sr-only" aria-label="People on this project">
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
                  <DropdownMenuItem onClick={() => openInFiles(folder.id)}>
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

      <div className={cn("flex shrink-0 flex-col gap-4 px-4 pt-5 @lg/project:px-6 @lg/project:pt-6", PAGE_HEADER_GROUP)}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="flex min-w-0 flex-1 basis-56 items-center gap-2.5">
            <PageHeaderIcon
              folder
              iconOnly
              nodeId={project.nodeId ?? folder?.id}
              icon={project.icon}
              canEdit={canEdit}
              fallback={<ProjectIcon className="size-7" />}
            />
            {/* The project's name is its folder's: a new name renames the folder. */}
            <TitleInput
              title={project.name}
              label="Project name"
              maxLength={100}
              disabled={!canEdit || update.isPending}
              onSave={(name) => update.mutate({ projectId: project.id, input: { name } })}
              className="truncate text-[24px] leading-9 font-semibold tracking-[-0.035em] focus:text-clip @lg/project:text-[28px]"
            />
          </div>
          {project.status ? (
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span
                aria-hidden
                className={cn(
                  "size-1.5 rounded-full",
                  project.status === "completed" ? "bg-success" : project.status === "in_progress" ? "bg-primary" : "bg-muted-foreground",
                )}
              />
              {projectStatusLabels[project.status]}
            </span>
          ) : null}
        </div>
        {/* Overview edits project.md, its first paragraph too. */}
        {blurb && tab !== "overview" ? <p className="line-clamp-2 text-sm leading-6 text-muted-foreground">{blurb}</p> : null}
        {project.error ? (
          <ProjectProblemBanner
            project={project}
            rootId={projectFile?.rootId ?? null}
            onOpenFile={projectFile ? () => openInFiles(projectFile.id) : undefined}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <LeadMenu project={project} onPick={(lead) => update.mutate({ projectId: project.id, input: { lead } })} />
          <TargetMenu project={project} onPick={(targetDate) => update.mutate({ projectId: project.id, input: { targetDate } })} />
        </div>
        <ProjectProgress done={project.progress.done} total={project.progress.total} inProgress={inProgress} />
      </div>

      {tab !== "overview" ? tabsRow(null) : null}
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
        // project.md in Home's editor: the tabs are its bar, with the file bar's slots at the right (who's here, Saved, Page | Markdown, Ask, ···).
        <FilePage
          nodeId={projectFile?.id}
          bar={tabsRow}
          missing={<p className="px-6 pt-5 text-sm text-muted-foreground">There's no project.md in {project.path}.</p>}
        />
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
            <PropertyPill
              className="max-w-full border-transparent bg-transparent px-1 font-normal"
              aria-label={`Lead: ${project.lead.name}`}
            >
              <span className="text-xs text-muted-foreground">Lead</span>
              <PersonMark name={project.lead.name} size={20} />
              <span className="truncate">{project.lead.name}</span>
            </PropertyPill>
          ) : (
            <PropertyPill className="border-transparent bg-transparent px-1" tone="empty" icon={<HugeiconsIcon icon={UserIcon} strokeWidth={1.75} aria-hidden />}>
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
            <PropertyPill
              className="border-transparent bg-transparent px-1 font-normal"
              aria-label={`Target ${formatDay(project.targetDate)}`}
            >
              <span className="text-xs text-muted-foreground">Target</span>
              <HugeiconsIcon icon={Calendar03Icon} strokeWidth={1.75} aria-hidden className="text-muted-foreground" />
              {formatDay(project.targetDate)}
            </PropertyPill>
          ) : (
            <PropertyPill className="border-transparent bg-transparent px-1" tone="empty" icon={<HugeiconsIcon icon={Calendar03Icon} strokeWidth={1.75} aria-hidden />}>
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
