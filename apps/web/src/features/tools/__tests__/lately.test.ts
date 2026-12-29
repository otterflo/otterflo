import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, ALEX, appAt, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { pluginActivityQuery } from "@/features/plugins/api";
import type { LatelyItem } from "@/features/plugins/types";
import { byDay, Lately, LatelyHistory, latelyPlaceName, latelyTag } from "../lately";

const DANA = { userId: "u-dana", name: "Dana Brooks" };
const ID = "d945f448-6f53-43f4-af5b-f8a05d0c4840";

const item = (over: Partial<LatelyItem> = {}): LatelyItem => ({
  id: "a-1",
  plugin: { id: ID, kind: "database", provider: "postgres", name: "Store analytics" },
  summary: "Read contacts, 12 rows",
  effect: "read",
  ability: null,
  outcome: "ran",
  live: false,
  agent: { id: "otterflo", name: "Otterflo" },
  person: { userId: ALEX, name: "Alex Morgan" },
  where: { kind: "chat", chatId: "c1", title: "Renewals this month" },
  decidedBy: null,
  waitingFor: null,
  runId: "r-1",
  approvalId: null,
  items: 1,
  at: "2026-12-26T09:30:00Z",
  ...over,
});

beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => void vi.unstubAllGlobals());

describe("what is worth saying about how it went", () => {
  it("is nothing for what simply went well", () => {
    expect(latelyTag(item(), ALEX)).toBeNull();
    expect(latelyTag(item({ decidedBy: DANA }), ALEX)).toBeNull();
  });

  it("says who it waits for, who said no and what a rule stopped", () => {
    expect(latelyTag(item({ outcome: "waiting" }), ALEX)).toEqual({ tone: "amber", text: "Waiting for you" });
    expect(latelyTag(item({ outcome: "waiting", waitingFor: DANA }), ALEX)).toEqual({ tone: "gray", text: "Waiting for Dana" });
    expect(latelyTag(item({ outcome: "denied", decidedBy: DANA }), ALEX)?.text).toBe("Dana Brooks said no");
    expect(latelyTag(item({ outcome: "denied", decidedBy: { userId: ALEX, name: "Alex Morgan" } }), ALEX)?.text).toBe("You said no");
    expect(latelyTag(item({ outcome: "refused" }), ALEX)).toEqual({ tone: "gray", text: "Blocked" });
    expect(latelyTag(item({ outcome: "failed" }), ALEX)?.tone).toBe("red");
  });

  it("doesn't claim that a change wasn't made when only its answer may be missing", () => {
    expect(latelyTag(item({ outcome: "failed", effect: "change" }), ALEX)).toEqual({ tone: "red", text: "Failed or no answer" });
    expect(latelyTag(item({ outcome: "failed", effect: "read" }), ALEX)?.text).toBe("Didn’t work");
  });
});

describe("where it happened", () => {
  it("is the name of the chat, the task or the routine", () => {
    expect(latelyPlaceName(item().where)).toBe("Renewals this month");
    expect(latelyPlaceName({ kind: "chat", chatId: "c1" })).toBe("A chat");
    expect(latelyPlaceName({ kind: "task", taskId: "HRTH-3", title: null })).toBe("HRTH-3");
    expect(latelyPlaceName({ kind: "routine", routineId: "r", name: "Weekly numbers" })).toBe("Weekly numbers");
    expect(latelyPlaceName(null)).toBeNull();
  });
});

describe("Lately on a page", () => {
  const app = async (items: LatelyItem[], days = [0, 0, 1, 0, 2, 0, 1]) => {
    const at = await appAt("/w/acme/plugins");
    at.queryClient.setQueryData(pluginActivityQuery(ACME, ID).queryKey, {
      pages: [{ plugins: [{ id: ID, kind: "database", days, total: 4, live: false, latest: items[0] ?? null }], items, next: null }],
      pageParams: [null],
    });
    return at;
  };
  const rows = Array.from({ length: 5 }, (_, n) => item({ id: `a-${n}`, summary: `Read ${n}`, at: `2026-12-2${6 - n}T09:30:00Z` }));

  it("shows the newest three, and the way to the rest", async () => {
    const html = (await app(rows)).drawn(createElement(Lately, { pluginId: ID }));
    expect(html.match(/data-slot="lately-row"/g)).toHaveLength(3);
    expect(html).toContain("Read 2");
    expect(html).not.toContain("Read 3");
    expect(html).toContain("History");
  });

  it("says when no agent has used it, without a way to an empty list", async () => {
    const html = (await app([])).drawn(createElement(Lately, { pluginId: ID, empty: "No agent has read it yet." }));
    expect(html).toContain("No agent has read it yet.");
    expect(html).not.toContain("History");
  });

  it("lists all of them by day in History, with how much it was used", async () => {
    const html = (await app(rows)).drawn(createElement(LatelyHistory, { pluginId: ID }));
    for (const row of rows) expect(html).toContain(row.summary);
    expect(html.replace(/<[^>]*>/g, "")).toContain("4 times in the last 7 days");
  });

  it("keeps the order it came in when it splits it by day", () => {
    const days = byDay([item({ id: "1", at: "2026-12-26T15:00:00Z" }), item({ id: "2", at: "2026-12-26T14:00:00Z" }), item({ id: "3", at: "2026-12-20T14:00:00Z" })], new Date("2026-12-26T18:00:00Z"));
    expect(days.map(({ items }) => items.map(({ id }) => id))).toEqual([["1", "2"], ["3"]]);
    expect(days[0]!.day).toContain("Today");
  });
});
