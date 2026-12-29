/**
 * The shell registry: the one list a screen edits to join the app (docs/specs/web-shell.md).
 *
 * - `menu`: the left menu's sections and their order, and `activities`: those and Settings, which
 *   is in the workspace menu. An entry brings its icon, side panel and routes.
 * - `slots`: parts of the frame a feature fills in, and overlays every signed-in screen keeps (the
 *   task composer and its C key).
 * - `commandSources`: what ⌘K searches, in `order`; `paletteSearch`: search in it (filters, the
 *   API's results, answers, the preview). Search has no page of its own since 2026-12-08.
 * - `statusItems`: the statuses in the workspace row.
 */
import { appsActivity } from "@/features/apps/activity";
import { chatsActivity } from "@/features/chats/activity";
import { codeActivity } from "@/features/code/activity";
import { designActivity } from "@/features/design/designs/activity";
import { DesktopOverlay } from "@/features/desktop/overlay";
import { DesktopStatus } from "@/features/desktop/status-item";
import { chatCommands } from "@/features/chats/commands";
import { filesActivity } from "@/features/files/activity";
import { fileCommands } from "@/features/files/commands";
import { DeletedInView } from "@/features/files/deleted-in-view";
import { historyActivity } from "@/features/history/activity";
import { inboxActivity } from "@/features/inbox/activity";
import { LiveOverlay } from "@/features/live/live-overlay";
import { pluginsActivity } from "@/features/plugins/activity";
import { routinesActivity } from "@/features/routines/activity";
import { RunsOverlay } from "@/features/runs/runs-overlay";
import { AgentsNotices } from "@/features/swarms/agents-notices";
import { SearchHotkey } from "@/features/search/hotkey";
import { paletteSearch as search } from "@/features/search/palette";
import { settingsActivity } from "@/features/settings/activity";
import { settingsCommands } from "@/features/settings/commands";
import { sourceCommands } from "@/features/sources/commands";
import { tasksActivity } from "@/features/tasks/activity";
import { taskCommands } from "@/features/tasks/commands";
import { TasksOverlay } from "@/features/tasks/overlay";
import type { ComponentType } from "react";
import type { ActivityDefinition } from "./activity";
import type { CommandSource, PaletteSearch } from "./commands";
import { HelpDialogs } from "./help-menu";
import type { MenuOrder } from "./menu";
import { accountCommands, navigationCommands } from "./shell-commands";
import type { ShellSlots } from "./slots";
import { PresenceStatus, SyncStatus } from "./status-items";
import { WorkspaceMenuItems } from "@/features/side-panel/workspace-menu-items";

/** The left menu's order. It never changes, so everyone finds a section where it was (a test pins it). */
export const menu: MenuOrder = {
  top: [filesActivity, inboxActivity, chatsActivity, tasksActivity, designActivity, codeActivity, appsActivity],
  bottom: [routinesActivity, historyActivity, pluginsActivity],
};

/**
 * Every section, in ⌘K's order. One that isn't in the menu works the same: its addresses, its side
 * panel and its place in ⌘K; only nothing in the menu is marked while it is open.
 */
export const activities: readonly ActivityDefinition[] = [...menu.top, ...menu.bottom, settingsActivity];

export const slots: ShellSlots = {
  // RunsOverlay: the run sheet any screen opens by a run's id, and the notices when a run ends.
  // LiveOverlay: the live view's session (presence, following) and the follow frame (features/live).
  // AgentsNotices: the notification when agents a lead started need the person (features/swarms/notify.ts).
  // SearchHotkey: ⌘⇧F opens the palette to search.
  // DeletedInView: says who deleted the file you have open, and brings it back.
  // HelpDialogs: the keyboard shortcuts (⌘/) and the feedback form that help opens.
  overlays: [TasksOverlay, SearchHotkey, DesktopOverlay, RunsOverlay, LiveOverlay, DeletedInView, AgentsNotices, HelpDialogs],
  // Layout, in the workspace menu (features/side-panel).
  workspaceMenuItems: WorkspaceMenuItems,
};

export const commandSources: readonly CommandSource[] = [fileCommands, chatCommands, taskCommands, sourceCommands, navigationCommands(activities), settingsCommands, accountCommands];

export const paletteSearch: PaletteSearch = search;

/**
 * The statuses in the workspace row, left of the agents at work and help (over the workspace's
 * square while the side panel is hidden). Each is a small icon that renders nothing when there's
 * nothing to say. DesktopStatus: conflicts and Claude Code's changes, in the Otterflo app only.
 */
export const statusItems: readonly ComponentType[] = [SyncStatus, DesktopStatus, PresenceStatus];
