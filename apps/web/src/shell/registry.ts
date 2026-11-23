/**
 * The shell registry: the one list a screen edits to join the app (docs/specs/web-shell.md).
 *
 * - `activities`: activity bar order. An entry brings its icon, side panel and routes.
 * - `slots`: parts of other screens a feature fills in (the chat column of the workbench), and
 *   overlays every signed-in screen keeps (the task composer and its C key).
 * - `commandSources`: what ⌘K searches, in `order`.
 * - `statusItems`: the status bar, left and right.
 */
import { chatsActivity } from "@/features/chats/activity";
import { ChatPanel } from "@/features/chats/chat-panel";
import { chatCommands } from "@/features/chats/commands";
import { filesActivity } from "@/features/files/activity";
import { fileCommands } from "@/features/files/commands";
import { inboxActivity } from "@/features/inbox/activity";
import { connectionsActivity, monitorsActivity, searchActivity } from "@/features/placeholders/activities";
import { settingsActivity } from "@/features/settings/activity";
import { tasksActivity } from "@/features/tasks/activity";
import { taskCommands } from "@/features/tasks/commands";
import { TasksOverlay } from "@/features/tasks/overlay";
import type { ActivityDefinition } from "./activity";
import type { CommandSource } from "./commands";
import { accountCommands, navigationCommands } from "./shell-commands";
import type { ShellSlots } from "./slots";
import { AgentStatus, PresenceStatus, RunnerStatus, SyncStatus } from "./status-items";

export const activities: readonly ActivityDefinition[] = [
  filesActivity,
  chatsActivity,
  tasksActivity,
  searchActivity,
  inboxActivity,
  monitorsActivity,
  connectionsActivity,
  settingsActivity,
];

export const slots: ShellSlots = {
  chatPanel: ChatPanel,
  overlays: [TasksOverlay],
};

export const commandSources: readonly CommandSource[] = [fileCommands, chatCommands, taskCommands, navigationCommands(activities), accountCommands];

export const statusItems = {
  start: [SyncStatus, RunnerStatus],
  end: [AgentStatus, PresenceStatus],
} as const;
