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
import { designActivity } from "@/features/design/designs/activity";
import { withChangesFromThisMac } from "@/features/desktop/changes-panel";
import { DesktopOverlay } from "@/features/desktop/overlay";
import { DesktopStatus } from "@/features/desktop/status-item";
import { ChatPanel } from "@/features/chats/chat-panel";
import { chatCommands } from "@/features/chats/commands";
import { filesActivity } from "@/features/files/activity";
import { fileCommands } from "@/features/files/commands";
import { inboxActivity } from "@/features/inbox/activity";
import { LiveOverlay } from "@/features/live/live-overlay";
import { FirstResultAside } from "@/features/onboarding/first-result";
import { pluginsActivity } from "@/features/plugins/activity";
import { routinesActivity } from "@/features/routines/activity";
import { RunsOverlay } from "@/features/runs/runs-overlay";
import { AgentsNotices } from "@/features/swarms/agents-notices";
import { searchActivity } from "@/features/search/activity";
import { searchCommands } from "@/features/search/commands";
import { SearchHotkey } from "@/features/search/hotkey";
import { settingsActivity } from "@/features/settings/activity";
import { sourceCommands } from "@/features/sources/commands";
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
  searchActivity,
  inboxActivity,
  chatsActivity,
  designActivity,
  tasksActivity,
  routinesActivity,
  pluginsActivity,
  settingsActivity,
];

export const slots: ShellSlots = {
  // In the Otterflo app the chat column can show "Changes from this Mac" (D14) instead.
  chatPanel: withChangesFromThisMac(ChatPanel),
  // RunsOverlay: the run sheet any screen opens by a run's id, and the notices when a run ends.
  // LiveOverlay: the live view's session (presence, following) and the follow frame (features/live).
  // AgentsNotices: the notification when agents a lead started need the person (features/swarms/notify.ts).
  overlays: [TasksOverlay, SearchHotkey, DesktopOverlay, RunsOverlay, LiveOverlay, AgentsNotices],
  asides: [FirstResultAside],
};

export const commandSources: readonly CommandSource[] = [fileCommands, chatCommands, taskCommands, searchCommands, sourceCommands, navigationCommands(activities), accountCommands];

export const statusItems = {
  // DesktopStatus: the drive's folder, conflicts and Claude Code's changes, in the Otterflo app only.
  start: [SyncStatus, DesktopStatus, RunnerStatus],
  end: [AgentStatus, PresenceStatus],
} as const;
