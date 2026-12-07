/*
 * A task's page, Linear-style (task-page.tsx): the title, the description and the activity under
 * it share one centered column that scrolls; the properties have a column of their own at the
 * right. `/dev/agents` draws an agent's task page with the same columns.
 */

/** The centered column the title, the description and the activity share. */
export const TASK_COLUMN = "mx-auto w-full max-w-[720px] px-10";

/** The Properties panel's column. */
export const PROPERTIES_COLUMN = "w-[272px] shrink-0 border-l border-border";
