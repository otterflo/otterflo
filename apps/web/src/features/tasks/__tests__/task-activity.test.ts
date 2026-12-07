import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TaskActivity } from "../task-activity";
import type { ActivityItem } from "../types";

/*
 * A task's activity sits under its description, Linear-style, on the task page and in a task file
 * in Files: "Activity", then what happened oldest first, then the comment box at its end.
 */

const ALEX = { userId: "u-alex", name: "Alex Morgan", agent: null };
const SAM = { userId: "u-sam", name: "Sam Taylor", agent: null };
const NOW = new Date("2026-12-06T12:00:00.000Z");

const comment = (id: string, by: typeof ALEX, content: string, at: string): ActivityItem => ({
  type: "comment",
  at,
  by,
  comment: { id, taskId: "MKT-12", content, author: by, createdAt: at },
});

const ITEMS: ActivityItem[] = [
  { type: "version", at: "2026-12-06T09:00:00.000Z", by: ALEX, version: 1, changes: [] },
  comment("c-1", SAM, "Can we ship this on Friday?", "2026-12-06T10:00:00.000Z"),
  { type: "version", at: "2026-12-06T10:30:00.000Z", by: ALEX, version: 2, changes: [{ field: "status", from: "todo", to: "in_progress" }] },
  comment("c-2", ALEX, "Yes, after the review.", "2026-12-06T11:00:00.000Z"),
];

const activity = (items: ActivityItem[]) =>
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(TaskActivity, {
        items,
        loading: false,
        taskId: "MKT-12",
        workspaceId: "ws-acme",
        me: ALEX.userId,
        live: null,
        liveRunId: null,
        now: NOW,
        scroller: { current: null },
      }),
    ),
  );

/** Where each piece first shows in the markup, in the order given. */
const positions = (html: string, pieces: string[]) => pieces.map((piece) => html.indexOf(piece));

describe("the activity under a task's description", () => {
  it("reads as a section: Activity, then what happened oldest first, then the comment box", () => {
    const html = activity(ITEMS);
    expect(html).toMatch(/^<section aria-label="Activity"/);
    const order = positions(html, [
      ">Activity</h2>",
      "created the task",
      "Can we ship this on Friday?",
      "moved it to In progress",
      "Yes, after the review.",
      'aria-label="Write a comment"',
    ]);
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("keeps the comment box when nothing happened yet", () => {
    const order = positions(activity([]), ["Nothing yet.", 'aria-label="Write a comment"']);
    expect(order.every((position) => position >= 0)).toBe(true);
    expect(order[0]).toBeLessThan(order[1]!);
  });
});
