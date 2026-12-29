import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { workingWord } from "@/features/chats/working-words";
import type { ActiveRunEntry } from "@/features/runs/api";
import { runningRow } from "@/features/runs/running";
import type { Team } from "@/lib/api/types";
import type { WorkRow } from "../at-work";
import type { Leads } from "../changed";
import { WorkingNowView } from "../working-now";

const NOW = new Date("2026-12-26T14:04:12.000Z");
const BLAKE = { userId: "u-blake", name: "Blake Parker" };
const RILEY = { userId: "u-riley", name: "Riley Moore" };
const DEVELOPMENT = { id: "t-dev", name: "Development", key: "DEV", rootId: "r-dev", color: "indigo", icon: "code", isGeneral: false, memberCount: 3, isMember: true } as Team;

const row = (id: string, patch: Partial<ActiveRunEntry> = {}, work: Partial<WorkRow> = {}): WorkRow => {
  const entry: ActiveRunEntry = {
    id,
    kind: "chat",
    title: "Invite emails bounce",
    target: { chatId: `chat-${id}` },
    status: "running",
    waiting: null,
    currentStep: "Running the tests",
    place: { kind: "cloud", name: "Otterflo cloud" },
    startedAt: "2026-12-26T14:00:00.000Z",
    costUsd: 0.2,
    agent: { id: "otterflo", name: "Otterflo" },
    startedBy: BLAKE,
    canStop: true,
    helpers: null,
    ...patch,
  };
  return { run: runningRow(entry, null, BLAKE.userId)!, branch: null, place: { kind: "team", team: DEVELOPMENT }, ...work };
};
const link = (leads: Leads) => ({ href: "url" in leads ? leads.url : `#${leads.item.kind}:${leads.item.kind === "chat" ? leads.item.chat.id : leads.item.kind === "task" ? leads.item.id : ""}`, onClick: () => undefined });

function render(rows: WorkRow[], failed = false): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(WorkingNowView, { rows, me: BLAKE.userId, link, onSheet: () => undefined, failed, onRetry: () => undefined })));
}
const textOf = (html: string) => html.replace(/<[^>]*>/g, "\u0001").split(/\u0001+/).map((part) => part.trim()).filter(Boolean);

beforeAll(() => vi.useFakeTimers({ now: NOW }));
afterAll(() => vi.useRealTimers());

describe("Working now", () => {
  it("isn't there while nothing works", () => {
    expect(render([])).toBe("");
  });

  it("says what works, what it does now, where, and for how long; and leads to its chat", () => {
    const html = render([row("1", {}, { branch: "fix/invite-bounce" })]);
    expect(textOf(html)).toEqual(["Working now", "Invite emails bounce", "Running the tests", "Branch", "fix/invite-bounce", "Development", "4m 12s"]);
    expect(html).toContain('href="#chat:chat-1"');
    expect(html).toContain('aria-label="An agent is working"');
  });

  it("says its otter word before its first step, which screen readers hear as Working", () => {
    const word = workingWord("1");
    expect(word).not.toBe("Working");
    expect(render([row("1", { currentStep: null })])).toContain(`<span aria-hidden="true">${word}</span><span class="sr-only">Working</span>`);
  });

  it("says in amber that one waits for the reader, where the branch would be", () => {
    const html = render([row("1", { status: "waiting_approval", waiting: { kind: "approval", id: "a-1", label: "Merge #217?" } as ActiveRunEntry["waiting"] }, { branch: "fix/invite-bounce" })]);
    expect(html).toMatch(/data-tone="amber"[^]*Waiting for you/);
    expect(textOf(html)).toContain("Merge #217?");
    expect(html).not.toContain("fix/invite-bounce");
  });

  it("moves its dots while an agent works or waits for the reader", () => {
    const seas = (patch: Partial<ActiveRunEntry>) => [...render([row("1", patch)]).matchAll(/data-slot="halftone-sea" data-state="(\w+)"/g)].map((match) => match[1]);
    expect(seas({})).toEqual(["working"]);
    expect(seas({ status: "waiting_approval", waiting: { kind: "approval", label: "Merge #217?" } })).toEqual(["working"]);
    expect(seas({ status: "waiting_approval", startedBy: RILEY })).toEqual(["done"]);
    expect(seas({ status: "queued" })).toEqual(["done"]);
  });

  it("says quietly that one waits for somebody else", () => {
    const html = render([row("1", { status: "waiting_approval", startedBy: RILEY })]);
    expect(textOf(html)).toContain("Waiting for Riley");
    expect(html).not.toContain('data-tone="amber"');
  });

  it("shows five, and offers the others", () => {
    const html = render(Array.from({ length: 7 }, (_, index) => row(String(index))));
    expect(html.split("<li").length - 1).toBe(5);
    expect(html).toContain("Show more");
  });

  it("says that it can't be read, only while it knows of none", () => {
    expect(textOf(render([], true))).toEqual(["Working now", "Can&#x27;t load what&#x27;s working now.", "Try again"]);
    expect(render([row("1")], true)).not.toContain("Try again");
  });
});
