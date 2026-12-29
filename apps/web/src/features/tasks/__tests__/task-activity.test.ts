import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TaskActivity } from "../task-activity";
import type { ActivityItem } from "../types";

/*
 * A task's activity sits under its description, on the task page and in a task file in Files:
 * "Activity", then what happened with the newest first, then the line to write a comment in.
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

const activity = (items: ActivityItem[] | undefined, more: Partial<ComponentProps<typeof TaskActivity>> = {}) =>
  renderToStaticMarkup(
    createElement(QueryClientProvider, { client: new QueryClient() }, createElement(TaskActivity, { items, taskId: "MKT-12", workspaceId: "ws-acme", me: ALEX.userId, reviewer: null, now: NOW, ...more })),
  );

/** That each piece shows, in the order given. */
function inOrder(html: string, pieces: string[]) {
  const positions = pieces.map((piece) => html.indexOf(piece));
  expect(positions.every((position) => position >= 0), pieces.filter((_, index) => positions[index]! < 0).join(", ")).toBe(true);
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);
}

describe("the activity under a task's description", () => {
  it("reads as a section: Activity, then what happened with the newest first, then the line for a comment", () => {
    const html = activity(ITEMS);
    const [, id] = html.match(/^<section aria-labelledby="([^"]+)"/)!;
    expect(html).toContain(`<h2 id="${id}"`);
    inOrder(html, [">Activity</h2>", "Yes, after the review.", "moved it to In progress", "Can we ship this on Friday?", "added it", 'aria-label="Write a comment"']);
  });

  it("keeps the line for a comment when nothing happened yet, while it loads and when it can't be read", () => {
    inOrder(activity([]), ["Nothing yet.", 'aria-label="Write a comment"']);
    const loading = activity(undefined, { loading: true });
    inOrder(loading, ['aria-label="Loading the activity"', 'aria-label="Write a comment"']);
    expect(loading).not.toContain("Nothing yet.");
    const failed = activity(undefined, { failed: true, onTryAgain: () => undefined });
    inOrder(failed, ["Can&#x27;t show the activity", "Try again", 'aria-label="Write a comment"']);
    expect(failed).not.toContain("Nothing yet.");
  });

  it("shows the newest of a long one, and offers the rest", () => {
    const many = Array.from({ length: 42 }, (_, index) => comment(`c-${index}`, SAM, `Comment number ${index}.`, new Date(Date.parse("2026-12-05T09:00:00.000Z") + index * 60_000).toISOString()));
    const html = activity(many);
    expect(html).toContain("Comment number 41.");
    expect(html).toContain("Comment number 12.");
    expect(html).not.toContain("Comment number 11.");
    expect(html).toContain("Show 12 earlier");
  });
});
