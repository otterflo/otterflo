import { createRootRoute } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
// Imported with the file (vi.mock below still applies), so loading the activity never counts
// against the test's time limit.
import { searchActivity } from "../activity";

const loaded = vi.hoisted(() => ({ page: 0 }));

// Counts every load of the page module.
vi.mock("../search-page", () => {
  loaded.page++;
  return { SearchPage: () => null };
});

describe("the Search activity", () => {
  it("loads the results page only when it's opened, and reads its address", async () => {
    expect(searchActivity).toMatchObject({ id: "search", path: "/search" });
    // The side panel loads with the shell; the page doesn't.
    expect(loaded.page).toBe(0);

    const [route] = searchActivity.routes(createRootRoute());
    const options = route!.options as { component: { preload?: () => Promise<void> }; validateSearch: (search: Record<string, unknown>) => unknown };
    expect(options.validateSearch({ q: "churn", kind: "chat", extra: 1 })).toEqual({ q: "churn", kind: "chat", team: undefined });
    await options.component.preload!();
    expect(loaded.page).toBe(1);
  });
});
