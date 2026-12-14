import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { teamsQuery } from "@/lib/api/queries";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { taskFileOf } from "@/shell/open-item";
import { FileIcon } from "@/features/files/file-icon";
import { previewKind } from "@/features/files/home/previews";
import { activityQuery, projectsQuery, taskQuery } from "@/features/tasks/queries";
import type { Task } from "@/features/tasks/types";
import { ONCE, useItems, useOpening, useTree } from "../../item-resolve";
import { taskFacts } from "../../item-views";
import { NodeImage } from "../pictures";
import { changedLabel, failureLines, runFailed, taskTrailing } from "../record-facts";
import { RecordErrorBox, RecordPanel, RecordThumbs, type RecordAction } from "../record-panel";
import { RecordPerson, RecordRow, RecordRowLocked, RecordRowSkeleton } from "../record-row";
import { isForbidden, joinFacts, teamOfKey, type RecordKindProps } from "./common";

/*
 * A task's row (Paper "Chat · Record cards library", 01 and 02): its status icon, key and title,
 * its assignee, and its due date or what its run is doing. Open: the agent's note, then for a task
 * in review the pictures its newest run changed, for one whose run failed the failure; then the
 * button that goes to it.
 */

/** The most pictures a task in review shows. */
const MAX_PICTURES = 4;

export function TaskRecord({ taskId, rowId, note, fallback }: RecordKindProps & { taskId: string }) {
  const items = useItems();
  const tree = useTree();
  const opening = useOpening();
  const task = useQuery({ ...taskQuery(items.workspaceId, taskId), ...ONCE });
  const teams = useQuery(teamsQuery(items.workspaceId));
  if (task.isPending) return <RecordRowSkeleton />;
  if (!task.data?.id) return isForbidden(task.error) ? <RecordRowLocked prefix={taskId} team={teamOfKey(taskId, teams.data)} /> : fallback;
  const data = task.data;
  const go = opening({ kind: "task", id: data.id!, title: data.title, file: taskFileOf(data, tree) });
  const facts = taskFacts(data, items.now);
  return (
    <RecordRow
      id={rowId}
      kind="task"
      href={go.href}
      onGo={go.onOpen}
      icon={data.status ? <TaskStatusIcon status={data.status} /> : <FileIcon name="task.md" />}
      prefix={data.id}
      title={data.title}
      lane={<RecordPerson person={data.assignee} />}
      trailing={taskTrailing(data, items.now)}
      tooltip={[`${facts.prefix} ${facts.title}`, ...facts.meta].join(" · ")}
    >
      <TaskPanel task={data} note={note} go={go} />
    </RecordRow>
  );
}

function TaskPanel({ task, note, go }: { task: Task; note?: ReactNode; go: { href: string; onOpen: () => void } }) {
  const items = useItems();
  const tree = useTree();
  const failed = runFailed(task);
  const review = task.status === "in_review";
  // The task's activity, for its newest run: what failed, or what it changed. Only for those two.
  const activity = useQuery({ ...activityQuery(items.workspaceId, task.id!), ...ONCE, enabled: failed || review });
  const projects = useQuery(projectsQuery(items.workspaceId));
  const project = task.projectId ? projects.data?.find((candidate) => candidate.id === task.projectId) : undefined;
  const run = (activity.data ?? [])
    .filter((item) => item.type === "run" && item.run)
    .sort((a, b) => b.at.localeCompare(a.at))[0]?.run;

  let glance: ReactNode = null;
  if (failed) {
    const failure = failureLines(run?.error, run?.finishedAt, items.now);
    glance = <RecordErrorBox title={failure.title} detail={failure.detail} />;
  } else if (review && run) {
    const pictures = run.changedFiles
      .map((path) => nodeAtPath(tree, path))
      .filter((node) => node && node.kind === "file" && previewKind({ name: node.name, mediaType: node.mediaType ?? null, kind: "file" }, node.size ?? null) === "image")
      .slice(0, MAX_PICTURES);
    if (pictures.length) {
      glance = (
        <RecordThumbs
          items={pictures.map((node) => ({
            key: node!.id,
            name: node!.name,
            picture: <NodeImage node={node!} workspaceId={items.workspaceId} />,
          }))}
        />
      );
    }
  }
  // The task's page holds its runs and its review: each of these goes there.
  const primary: RecordAction = { label: failed ? "See the run" : review ? "Review" : "Open task", ...go };
  return (
    <RecordPanel note={note} primary={primary} meta={joinFacts(project?.name, changedLabel("Updated", task.updatedAt, items.now))}>
      {glance}
    </RecordPanel>
  );
}
