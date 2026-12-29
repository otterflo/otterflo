import { createRootRoute } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
// Imported with the file (vi.mock below still applies), so loading the activity and the shell it
// brings never counts against the test's time limit.
import { inboxActivity } from "../activity";

const loaded = vi.hoisted(() => ({ page: 0 }));

// Counts every load of the page module.
vi.mock("../inbox-page", () => {
  loaded.page++;
  return { InboxPage: () => null };
});

describe("the Inbox activity", () => {
  it("loads the Inbox page only when it's opened, like the task pages", async () => {
    // The count in the left menu and the side panel load with the shell; the page doesn't.
    expect(loaded.page).toBe(0);

    const [route] = inboxActivity.routes(createRootRoute());
    const component = route!.options.component as { preload?: () => Promise<void> };
    expect(typeof component.preload).toBe("function");
    await component.preload!();
    expect(loaded.page).toBe(1);
  });
});
