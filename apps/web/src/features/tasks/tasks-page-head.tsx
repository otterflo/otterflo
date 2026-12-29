import { useContext, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import type { PartIcon } from "@otterflo/ui/components/icon-slot";
import { Crumbs, HeaderButton } from "@otterflo/ui/components/page-header";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { Segmented } from "@otterflo/ui/components/segmented";
import { FolderAddIcon, HugeiconsIcon, KanbanIcon, LeftToRightListBulletIcon, TaskAdd01Icon } from "@otterflo/ui/lib/icons";
import { PageTop } from "@/shell/page-top";
import { SidePanelControlContext } from "@/shell/window-chrome";
import { countText } from "./counts";
import { filterCount, MoreFilters, NO_FILTER, WhoFilter, type TaskFilter } from "./task-filter";
import type { TaskView } from "./task-paths";
import { tasksUi, type ComposerDefaults } from "./tasks-ui";
import type { Project } from "./types";
import { TasksIcon } from "./work-icons";

const VIEWS = [
  { value: "board", label: "Board", icon: KanbanIcon },
  { value: "list", label: "List", icon: LeftToRightListBulletIcon },
] as const;

/** Board or List, in a header. */
export const ViewSwitch = ({ view, onChange }: { view: TaskView; onChange: (view: TaskView) => void }) => <Segmented label="View" value={view} onChange={onChange} items={VIEWS} />;

/** "11 of 23 tasks", and "23 tasks" when the page shows all there are. Null when there is nothing to count. */
export function countLine(shown: number, all: number, more = false): string | null {
  if (all === 0) return null;
  const tasks = all === 1 && !more ? "task" : "tasks";
  return shown === all ? `${countText(all, more)} ${tasks}` : `${countText(shown)} of ${countText(all, more)} ${tasks}`;
}

export interface TasksPageHeadProps {
  /** The page's name: "Due this week", or the team folder's. */
  title: string;
  /** A team folder's own icon, 28. */
  icon?: PartIcon;
  /** What `countLine` says, or null until it is known. */
  count: string | null;
  view: TaskView;
  onView: (view: TaskView) => void;
  filter: TaskFilter;
  onFilter: (filter: TaskFilter) => void;
  /** The projects a filter can take. */
  projects: readonly Project[];
  /** What New task and New project start with here, or null for someone who may add none. */
  newTask: ComposerDefaults | null;
  /** The page is about one person already, so whose tasks it shows is in ··· and not beside its name. */
  mine?: boolean;
}

/**
 * The top of every page of tasks: "Tasks" with Board or List and ···, then the page's name, how many it
 * shows, and whose. "Clear filters" stands beside the number while a filter is on.
 */
export function TasksPageHead({ title, icon, count, view, onView, filter, onFilter, projects, newTask, mine = false }: TasksPageHeadProps) {
  return (
    <>
      <PageTop
        actions={
          <>
            <ViewSwitch view={view} onChange={onView} />
            <PageMenu filter={filter} onFilter={onFilter} projects={projects} newTask={newTask} mine={mine} />
          </>
        }
      >
        <Crumbs items={[{ icon: <TasksIcon />, label: "Tasks" }]} />
      </PageTop>
      <div className="shrink-0 px-6 pt-5 pb-3.5">
        <PageTitle
          // As high with nothing at its right, so the tasks start at one place on every page.
          className="min-h-9"
          icon={icon}
          count={
            count === null ? null : (
              <>
                {count}
                {filterCount(filter) > 0 ? <ClearFilters onClick={() => onFilter(NO_FILTER)} /> : null}
              </>
            )
          }
          actions={mine ? null : <WhoFilter filter={filter} onChange={onFilter} />}
        >
          {title}
        </PageTitle>
      </div>
    </>
  );
}

const ClearFilters = ({ onClick }: { onClick: () => void }) => (
  <>
    {" · "}
    <button type="button" onClick={onClick} className="rounded-sm text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline">
      Clear filters
    </button>
  </>
);

/** ···: the rest of the filter, and what else can be made here. The side panel has New task on top, so it is in here only while that is hidden. */
function PageMenu({ filter, onFilter, projects, newTask, mine }: Pick<TasksPageHeadProps, "filter" | "onFilter" | "projects" | "newTask" | "mine">) {
  const hiddenPanel = useContext(SidePanelControlContext)?.open === false;
  const items: ReactNode[] = newTask
    ? [
        hiddenPanel ? (
          <DropdownMenuItem key="task" onClick={() => tasksUi.openQuickCreate(newTask)}>
            <HugeiconsIcon icon={TaskAdd01Icon} strokeWidth={1.5} />
            New task
            <DropdownMenuShortcut>C</DropdownMenuShortcut>
          </DropdownMenuItem>
        ) : null,
        <DropdownMenuItem key="project" onClick={() => tasksUi.openCreateProject(newTask.teamId ? { teamId: newTask.teamId } : {})}>
          <HugeiconsIcon icon={FolderAddIcon} strokeWidth={1.5} />
          New project
        </DropdownMenuItem>,
      ]
    : [];
  return (
    <DropdownMenu>
      {/* `ml-1`: as far from Board and List while the menu is open, which puts something between the two. */}
      <DropdownMenuTrigger render={<HeaderButton label="More" className="ml-1" />} />
      <DropdownMenuContent align="end" className="w-52">
        <MoreFilters filter={filter} onChange={onFilter} projects={projects} who={mine} />
        {items.length > 0 ? <DropdownMenuSeparator /> : null}
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
