import { describe, expect, it } from "vitest";
import { requestRows, requestTitle } from "../inbox-rows";
import type { PluginRequest } from "../types";

const request = (extra: Partial<PluginRequest> = {}): PluginRequest => ({
  id: "req-1",
  provider: "notion",
  providerName: "Notion",
  group: "files_and_data",
  requestedBy: { userId: "u-sam", name: "Sam Taylor" },
  createdAt: "2026-12-05T09:00:00Z",
  connectedAt: null,
  doneAt: null,
  ...extra,
});

describe("requests to connect a plugin in the Inbox (Q5)", () => {
  it("says who asks for what", () => {
    expect(requestTitle(request())).toBe("Sam Taylor asks to connect Notion");
  });

  it("needs owners and admins until they mark it done or the plugin is connected", () => {
    const rows = requestRows([
      request(),
      request({ id: "req-2", doneAt: "2026-12-05T10:00:00Z" }),
      request({ id: "req-3", connectedAt: "2026-12-05T11:00:00Z" }),
    ]);
    expect(rows.needsYou.map((row) => [row.key, row.at])).toEqual([["plugin-request:req-1", "2026-12-05T09:00:00Z"]]);
    expect(rows.handled.map((row) => [row.key, row.at])).toEqual([
      ["plugin-request:req-2", "2026-12-05T10:00:00Z"],
      ["plugin-request:req-3", "2026-12-05T11:00:00Z"],
    ]);
  });
});
