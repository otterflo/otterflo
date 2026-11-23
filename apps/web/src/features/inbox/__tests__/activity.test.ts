import { createRootRoute } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => ({ page: 0 }));

// Counts every load of the page module.
vi.mock("../inbox-page", () => {
  loaded.page++;
  return { InboxPage: () => null };
});

describe("the Inbox activity", () => {
  it("loads the Inbox page only when it's opened, like the task pages", async () => {
    const { inboxActivity } = await import("../activity");
    // The activity bar's badge and the side panel load with the shell; the page doesn't.
    expect(loaded.page).toBe(0);

    const [route] = inboxActivity.routes(createRootRoute());
    const component = route!.options.component as { preload?: () => Promise<void> };
    expect(typeof component.preload).toBe("function");
    await component.preload!();
    expect(loaded.page).toBe(1);
  });
});
