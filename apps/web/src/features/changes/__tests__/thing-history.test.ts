import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { EntryBy } from "../change-entries";
import { HistoryLine, ThingHistory, type LinePlace, type ThingChange, type ThingHistoryProps } from "../thing-history";

const active = { me: { user: { id: "u-alex", name: "Alex Morgan" } }, workspace: { id: "w1" } } as unknown as ActiveWorkspace;
const draw = (element: ReactElement) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(ActiveWorkspaceContext, { value: active }, element)));

const you: EntryBy = { kind: "you", text: "You", userId: "u-alex", name: "Alex Morgan", agent: null, routine: null };
const otterflo: EntryBy = { kind: "agent", text: "Otterflo, for you", userId: "u-alex", name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" }, routine: null };
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const change = (key: string, when: string, by = otterflo, title = `Change ${key}`): ThingChange => ({ key, at: when, by, title });

const three = [change("c", at(28, 8, 49)), change("b", at(28, 7, 5), you), change("a", at(18, 16, 12))];
const list = (more: Partial<ThingHistoryProps<ThingChange>> = {}) => draw(createElement(ThingHistory<ThingChange>, { history: { changes: three }, selected: "b", onSelect: () => undefined, ...more }));

/** The rows, as their attributes and their words. */
const rows = (html: string) => [...html.matchAll(/<button[^>]*role="option"[^>]*>.*?<\/button>/g)].map(([row]) => ({ row, words: row.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 28, 9, 0) });
});
afterEach(() => vi.useRealTimers());

describe("the list of a thing's changes", () => {
  it("goes by day, with who did it and the time alone", () => {
    const html = list();
    expect([...html.matchAll(/role="group" aria-label="([^"]*)"/g)].map(([, day]) => day)).toEqual(["Today", "Friday, December 18"]);
    expect(rows(html).map(({ words }) => words)).toEqual(["Change c 8:49 AM Otterflo, for you", "AM Change b 7:05 AM You", "Change a 4:12 PM Otterflo, for you"]);
  });

  it("has one row picked, and Tab leads to it", () => {
    const [first, second, third] = rows(list()).map(({ row }) => row);
    expect([first, second, third].map((row) => /aria-selected="true"/.test(row!))).toEqual([false, true, false]);
    expect([first, second, third].map((row) => /tabindex="0"/i.test(row!))).toEqual([false, true, false]);
  });

  it("can be reached before anything is picked", () => {
    expect(rows(list({ selected: null })).map(({ row }) => /tabindex="0"/i.test(row))).toEqual([true, false, false]);
  });

  it("says nothing with its weight about what is picked", () => {
    const same = three.map((each) => ({ ...each, by: otterflo }));
    const weights = rows(list({ history: { changes: same } })).map(({ row }) => [...row.matchAll(/font-\w+/g)].map(([each]) => each));
    expect(new Set(weights.map(String)).size).toBe(1);
  });

  it("draws a page's own lines", () => {
    const Line = ({ change: each, ...place }: { change: ThingChange } & LinePlace) =>
      createElement(HistoryLine, { change: each, title: "Reorder moved up", words: [{ text: "132 words", mark: "removed" }, { text: "32 words", mark: "added" }, { text: "1 link" }], note: place.selected ? "You asked for it" : null, ...place });
    const [first, second] = rows(list({ line: Line }));
    expect(first!.words).toBe("Reorder moved up 8:49 AM Otterflo, for you 132 words 32 words 1 link");
    expect(second!.words).toContain("You asked for it");
    expect(first!.row).toMatch(/<del[^>]*>132 words<\/del><ins[^>]*>32 words<\/ins>/);
  });

  it("offers older ones, and says when there is nothing, that it loads, and that it couldn't", () => {
    expect(list({ history: { changes: three, more: () => undefined } })).toContain("Show older changes");
    expect(list({ history: { changes: [] } })).toContain("Nothing changed here yet.");
    expect(list({ history: { changes: [] }, empty: "Nobody changed this routine yet." })).toContain("Nobody changed this routine yet.");
    // Nothing yet, and older ones to look for.
    expect(list({ history: { changes: [], more: () => undefined } })).toContain("Show older changes");
    expect(list({ history: { changes: null } })).toMatch(/aria-busy="true" aria-label="Loading"/);
    const failed = list({ history: { changes: null, failed: true, retry: () => undefined } });
    expect([failed.includes("Couldn&#x27;t load what changed."), failed.includes("Try again")]).toEqual([true, true]);
  });

  it("keeps its box under the list", () => {
    const html = list({ box: createElement("p", null, "Ask here") });
    expect(html.indexOf("Ask here")).toBeGreaterThan(html.lastIndexOf('role="option"'));
  });
});
