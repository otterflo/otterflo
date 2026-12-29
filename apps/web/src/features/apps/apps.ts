import { codeActivity } from "@/features/code/activity";
import { designActivity } from "@/features/design/designs/activity";
import { tasksActivity } from "@/features/tasks/activity";
import type { MenuApp } from "@/shell/menu";

/** The apps: each brings its own name, icon and first page, the same as in the left menu. Their order is `MENU_APPS`. */
export const APPS = { tasks: tasksActivity, design: designActivity, code: codeActivity } satisfies Record<MenuApp, unknown>;
