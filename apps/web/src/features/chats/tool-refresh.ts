import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { filesHomeKeys } from "@/features/files/home/api";
import { codeKeys } from "@/features/code/api";
import { githubKeys } from "@/features/github/api";
import { historyKey } from "@/features/history/api";
import { instructionKeys } from "@/features/instructions/api";
import { memoryKeys } from "@/features/memory/api";
import { pluginKeys } from "@/features/plugins/api";
import { routineKeys } from "@/features/routines/api";
import { skillKeys } from "@/features/skills/api";
import { taskKeys } from "@/features/tasks/queries";
import { mapKeys } from "@/features/workspace-map/api";
import { queryKeys } from "@/lib/api/queries";
import type { RunState } from "./run-state";
import type { RunEvent } from "./run-types";
import { runSteps } from "./session/posts";

/*
 * What an agent's step changes on the page beside the chat: a tool, then what to ask the server
 * again. ./use-runs.ts reads it when a step ends, and once more when its run does.
 *
 * A page that shows something an agent can change adds its line. Files and designs need none for
 * what is in them: that comes by itself, over the files' own feed (lib/tree). The lines here are for
 * what the server keeps beside them.
 */

/** Where the run works. */
export interface RunPlace {
  workspaceId: string;
  chatId: string | null;
  taskId: string | null;
}

/** The start of the queries' keys: all that begins with one is asked again, at once where it is on screen, the rest when it is next. */
type Changes = (place: RunPlace) => readonly QueryKey[];

// Lists, projects, a task, its designs and its activity.
const tasks: Changes = ({ workspaceId }) => [taskKeys.all(workspaceId)];
// And History, which hears of files by itself but not of these, and the chats: a routine's chat stands among them.
const routines: Changes = ({ workspaceId }) => [routineKeys.all(workspaceId), historyKey(workspaceId), queryKeys.chats(workspaceId)];
// Home's list of what changed, and the map of the folders.
const files: Changes = ({ workspaceId }) => [filesHomeKeys.home(workspaceId), mapKeys.map(workspaceId)];
// A design's live data and its checks.
const designs: Changes = ({ workspaceId }) => [["workspaces", workspaceId, "designs"]];
const comments: Changes = ({ workspaceId }) => [["workspaces", workspaceId, "files"]];
// A repo's branches and pull requests, wherever they show, and the ones of this chat or task.
const github: Changes = ({ workspaceId, chatId, taskId }) => [
  githubKeys.mounts(workspaceId),
  codeKeys.changes(workspaceId),
  historyKey(workspaceId),
  ...(chatId ? [githubKeys.chatBranches(chatId)] : []),
  ...(taskId ? [githubKeys.taskBranches(workspaceId, taskId)] : []),
];
const skills: Changes = ({ workspaceId }) => [skillKeys.all(workspaceId)];
// An account's page, whichever one is open, and the lists of accounts.
const plugins: Changes = ({ workspaceId }) => [pluginKeys.list(workspaceId), ["plugin-accounts"]];

/** By the tool's name on Otterflo's own server, or in the agent's sandbox. */
export const TOOL_REFRESH: Readonly<Record<string, Changes>> = {
  create_task: tasks,
  update_task: tasks,

  create_routine: routines,
  update_routine: routines,

  write_file: files,
  restore_version: files,
  convert_document: files,
  generate_image: files,

  // One made for a task shows on the task.
  design_create: (place) => [...files(place), ...tasks(place)],
  design_create_artboard: designs,
  design_write_html: designs,
  design_update_styles: designs,
  design_set_text: designs,
  design_rename_nodes: designs,
  design_move_nodes: designs,
  design_duplicate_nodes: designs,
  design_delete_nodes: designs,
  design_add_asset: designs,
  design_bind_data: designs,
  design_unbind: designs,

  add_comment: comments,
  reply_comment: comments,
  resolve_comment: comments,

  git_push: github,
  git_force_push: github,
  open_pull_request: github,
  update_pull_request: github,
  update_pull_request_branch: github,
  merge_pull_request: github,
  watch_pull_request: github,
  comment_on_pull_request: github,
  reply_to_review_comment: github,
  resolve_review_thread: github,

  update_instructions: ({ workspaceId }) => [instructionKeys.all(workspaceId)],
  remember: ({ workspaceId }) => [memoryKeys.all(workspaceId)],
  save_skill: skills,
  delete_skill: skills,

  change_plugin_rules: plugins,
};

/** A tool as the table names it: an agent may say `mcp__otterflo__create_task`. */
const nameOf = (tool: string): string => tool.split(/__|:/).at(-1)!.toLowerCase();

/** A beat for the server's own lists to catch up, and one question for steps that end together. */
export const SETTLE_MS = 350;
/** What ended longer ago is read again, as when a chat opens: it changes nothing now. */
const NEW_FOR_MS = 60_000;

const isNew = (at: string | number | null | undefined): boolean => at == null || Date.now() - new Date(at).getTime() < NEW_FOR_MS;

export interface PageRefresh {
  /** An event of a run, once `run` has it. */
  event: (event: RunEvent, run: RunState) => void;
  /** A run ended: what its tools changed is asked once more, for what the server only knew after they answered. */
  ended: (run: RunState) => void;
}

/** Keeps the page beside a chat fresh while agents work in the workspace. */
export function pageRefresh(queryClient: QueryClient, workspaceId: string): PageRefresh {
  const waiting = new Map<string, QueryKey>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const ask = (tools: readonly string[], { run }: RunState) => {
    const place = { workspaceId, chatId: run?.chatId ?? null, taskId: run?.taskId ?? null };
    for (const tool of tools) for (const key of TOOL_REFRESH[nameOf(tool)]?.(place) ?? []) waiting.set(JSON.stringify(key), key);
    if (!waiting.size) return;
    timer ??= setTimeout(() => {
      timer = null;
      const keys = [...waiting.values()];
      waiting.clear();
      for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey });
    }, SETTLE_MS);
  };

  return {
    event: (event, run) => {
      if (event.type !== "step.finished" || !isNew(event.at)) return;
      const step = runSteps(run).find((each) => each.stepId === event.stepId);
      if (step) ask([step.tool.name], run);
    },
    ended: (run) => {
      if (isNew(run.run?.finishedAt)) ask(runSteps(run).map((step) => step.tool.name), run);
    },
  };
}
