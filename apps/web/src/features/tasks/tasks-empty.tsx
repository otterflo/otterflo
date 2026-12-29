import { useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { AskFirst } from "@/features/empty/ask-first";
import { TasksPicture } from "@/features/empty/pictures";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { listFiles, type TreeState } from "@/lib/tree/tree-state";
import { PageTop } from "@/shell/page-top";
import { tasksUi, type ComposerDefaults } from "./tasks-ui";
import { TasksIcon } from "./work-icons";

/** A page with little more than its title says nothing to work from. Setup makes such a roadmap. */
const SOMETHING = 40;

/** What the line says. An agent can only work from a roadmap that is there, in a place the person can open. */
export const firstWords = (tree: TreeState): string =>
  listFiles(tree).some(({ node }) => (node.size ?? SOMETHING) >= SOMETHING && /\broadmap\b.*\.(md|docx?|pdf|xlsx|csv)$/i.test(node.name)) ? "Make tasks from the roadmap" : "Make a plan for this week";

/**
 * Any page of tasks while there is no task at all that the person can see: one line for an agent to make
 * the first ones, or New task. Someone who may add none reads only that there is nothing.
 */
export function NoTasksAtAll({ newTask, folderId }: { newTask: ComposerDefaults | null; /** The team folder the page is about, by its node. */ folderId?: string }) {
  const tree = useTreeState();
  const words = useMemo(() => firstWords(tree), [tree]);
  return (
    <>
      <PageTop>
        <Crumbs items={[{ icon: <TasksIcon />, label: "Tasks" }]} />
      </PageTop>
      <EmptyState
        as="h1"
        picture={<TasksPicture />}
        title="Nothing to do yet"
        ask={<AskFirst words={words} focusId={folderId} label="What to do first" />}
        action={
          newTask ? (
            <Button variant="ghost" size="page" onClick={() => tasksUi.openQuickCreate(newTask)}>
              New task
            </Button>
          ) : undefined
        }
      />
    </>
  );
}
