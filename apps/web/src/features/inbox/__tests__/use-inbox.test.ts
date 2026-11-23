import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { taskKeys } from "@/features/tasks/queries";
import { inboxKeys } from "../use-inbox";

describe("Inbox query keys", () => {
  it("sit under the tasks' key, so refreshing tasks refreshes the Inbox's task rows", async () => {
    const queryClient = new QueryClient();
    const keys = inboxKeys("ws-1");
    for (const key of [keys.reviews, keys.task("MKT-12"), keys.taskRun("MKT-12")]) {
      expect(key.slice(0, taskKeys.all("ws-1").length)).toEqual([...taskKeys.all("ws-1")]);
      queryClient.setQueryData(key, []);
    }
    // Another workspace's Inbox stays as it is.
    queryClient.setQueryData(inboxKeys("ws-2").reviews, []);

    await queryClient.invalidateQueries({ queryKey: taskKeys.all("ws-1") });

    expect(queryClient.getQueryState(keys.reviews)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(keys.task("MKT-12"))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(keys.taskRun("MKT-12"))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(inboxKeys("ws-2").reviews)?.isInvalidated).toBe(false);
  });
});
