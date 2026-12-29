import { useMemo } from "react";
import { PageRow } from "@otterflo/ui/components/page-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { HugeiconsIcon, PlusSignIcon } from "@otterflo/ui/lib/icons";
import { MoreRows } from "@/features/files/home/home-section";
import { useHomeLinks } from "@/features/files/home/use-home-links";
import { useShowMore } from "@/features/files/home/use-show-more";
import { useCanWrite } from "@/features/files/use-teams";
import { ItemIcon } from "@/features/icons";
import { tasksUi } from "@/features/tasks/tasks-ui";
import { ProjectIcon } from "@/features/tasks/work-icons";
import type { Team } from "@/lib/api/types";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { childrenOf, type TreeState } from "@/lib/tree/tree-state";
import type { OpenItem } from "@/shell/open-item";
import { leftText, progressShare, type TeamProject } from "./teamspaces";

/** Projects at first. */
const FIRST = 8;
const nothing = () => {};

/** Where a project opens: its page, else its place in Tasks, else its folder in the tree. */
export function projectLeads(tree: TreeState, { nodeId, name, project }: Pick<TeamProject, "nodeId" | "name" | "project">): OpenItem {
  const page = childrenOf(tree, nodeId).find((child) => child.kind === "file" && child.name.toLowerCase() === "project.md");
  if (page) return { kind: "node", node: { id: page.id, name: page.name } };
  if (project) return { kind: "project", project: { id: project.id, name: project.name }, folder: { id: nodeId, name } };
  return { kind: "node", node: { id: nodeId, name, kind: "folder" } };
}

/** What still goes on first, in the order given. */
export function openFirst(projects: readonly TeamProject[]): TeamProject[] {
  const isOver = ({ project }: TeamProject) => project?.status === "completed" || project?.status === "canceled";
  return [...projects.filter((each) => !isOver(each)), ...projects.filter(isOver)];
}

/** A team folder's projects: the folders in its Projects folder, each with how much is left. */
export function TeamProjects({ team, projects }: { team: Team; projects: readonly TeamProject[] }) {
  const tree = useTreeState();
  const link = useHomeLinks(nothing);
  const canWrite = useCanWrite()(team.rootId);
  const { shown, list, more } = useShowMore(useMemo(() => openFirst(projects), [projects]), FIRST);
  return (
    <section aria-labelledby="team-projects" className="flex flex-col pt-[26px]">
      <SectionTitle
        id="team-projects"
        className="px-1"
        action={
          canWrite ? (
            <button type="button" onClick={() => tasksUi.openCreateProject({ teamId: team.id })} className="flex items-center gap-[5px] text-link! outline-none">
              <HugeiconsIcon icon={PlusSignIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              New project
            </button>
          ) : null
        }
      >
        Projects
      </SectionTitle>
      {projects.length === 0 ? (
        <p className="px-1 pt-1 text-sm text-muted-foreground">No projects yet. A project is a folder in Projects, with its own tasks.</p>
      ) : (
        <ul ref={list} aria-labelledby="team-projects" className="[&>li:last-child>*]:border-transparent">
          {shown.map((project) => (
            <li key={project.nodeId}>
              <PageRow
                lead={<ItemIcon nodeId={project.nodeId} icon={project.project?.icon} size="md" fallback={<ProjectIcon className="size-5" />} />}
                title={project.name}
                titleClassName="leading-[22px]"
                side={
                  <>
                    <span className="text-xs text-muted-foreground">{leftText(project.progress)}</span>
                    <span aria-hidden className="h-1.5 w-30 overflow-hidden rounded-[3px] bg-meter-track @max-[460px]/page:w-16">
                      <span className="block h-full rounded-[3px] bg-primary" style={{ width: `${Math.round(progressShare(project.progress) * 100)}%` }} />
                    </span>
                  </>
                }
                render={<a {...link({ item: projectLeads(tree, project) })} />}
                className="min-h-12 border-b border-line-subtle pointer-coarse:min-h-12"
              />
            </li>
          ))}
        </ul>
      )}
      {more ? <MoreRows onClick={more} /> : null}
    </section>
  );
}
