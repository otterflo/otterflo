import { createElement } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { appAt, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import type { Approval } from "@/features/chats/run-types";
import { approvalKey } from "@/features/inbox/approval-query";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";
import { emptyTree } from "@/lib/tree/tree-state";
import { ASK_TO_MERGE, INBOX_CARDS, SAM } from "../fixtures";
import { leadGroups } from "../group";
import { agentsInboxRows, mergeAllInboxRows, type AgentsGroupRow } from "../inbox-rows";
import { ItemStateProvider } from "@/features/inbox/item-page";
import { AgentsGroupView, MergeAllView } from "../inbox-view";

/*
 * What the subagents of one lead ask, on one page: the cards their chats have, each with its own
 * answers, and one for all the pushes and all the merges.
 */

vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<typeof import("@/lib/storage/workspace-storage")>()), useTreeState: () => emptyTree }));
vi.stubGlobal("localStorage", memoryStorage());

let app: Awaited<ReturnType<typeof appAt>>;
beforeAll(async () => {
  app = await appAt("/w/acme/inbox");
  app.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
});

const LINE = { viewerId: "u-alex", handled: false, teamOf: () => null };
const group = leadGroups(INBOX_CARDS)[0]!;

const grouped = (cards: Approval[]) => {
  const item: AgentsGroupRow = { key: group.key, at: group.at, group: { ...group, cards } };
  for (const card of cards) app.queryClient.setQueryData(approvalKey(card.id), card);
  return app.drawn(createElement(AgentsGroupView, { item, line: agentsInboxRows.line(item, LINE), handled: false, onAnswered: () => undefined }));
};
const merges = (cards: Approval[]) => {
  const item = { key: "agents:merge-all", at: group.at, cards };
  return app.drawn(createElement(MergeAllView, { item, line: mergeAllInboxRows.line(item, LINE), handled: false, onAnswered: () => undefined }));
};
/** The answers that are filled: `data-variant="default"`. */
const filled = (html: string) => buttons([...html.matchAll(/<button[^>]*data-variant="default"[^>]*>.*?<\/button>/g)].map(([button]) => button).join(""));
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, "|")
    .replace(/&#x27;/g, "'")
    .replace(/(?:\|\s*)+/g, "|");
const buttons = (html: string) => [...html.matchAll(/<button[^>]*data-slot="button"[^>]*>(.*?)<\/button>/g)].map(([, inside]) => inside!.replace(/<kbd.*?<\/kbd>/g, "").replace(/<[^>]+>/g, ""));

describe("what a lead's subagents ask", () => {
  it("is every card of theirs with its own answers, and one for all the pushes", () => {
    const html = grouped(group.cards);
    expect(words(html)).toContain("|Claude Code's agents ask 3 things|Claude Code · 3 subagents it started|");
    for (const of of ["DEV-14", "DEV-13", "DEV-16"]) expect(words(html)).toContain(of);
    const all = buttons(html);
    expect(all.filter((label) => label === "Allow once")).toHaveLength(2);
    expect(all.filter((label) => label === "Merge")).toHaveLength(1);
    expect(all.filter((label) => label.startsWith("Allow all") || label.startsWith("Merge all"))).toEqual(["Allow all 2 pushes"]);
  });

  it("no key answers several at once: one that just came would be among them", () => {
    const [all] = /<button[^>]*>(?:(?!<\/button>).)*Allow all 2 pushes<\/button>/.exec(grouped(group.cards))!;
    expect(all).not.toContain("aria-keyshortcuts");
  });

  it("shows a teammate the cards, and nothing to press", () => {
    const html = grouped(group.cards.map((card) => ({ ...card, requestedFor: SAM })));
    expect(html.match(/data-approval-card="/g)).toHaveLength(3);
    expect(words(html)).toContain("Waiting for Sam");
    expect(buttons(html)).toEqual([]);
  });

  it("tells a stray click which of the cards go out through an app", () => {
    const [push, ...others] = group.cards;
    const email = { ...push!, id: "ap-email", tool: "run_plugin_api", plugin: EMAIL_CARD };
    const html = grouped([email, push!, ...others]);
    expect(html).toContain('data-approval-card="ap-email" data-goes-out="true"');
    expect(html).toContain(`data-approval-card="${push!.id}"`);
    expect(html.match(/data-goes-out/g)).toHaveLength(1);
    // It is no push, whatever else is allowed at once.
    expect(buttons(html)).toContain("Allow all 2 pushes");
    expect(buttons(html)).toContain("Send to 3");
  });

  it("a single card has the page to itself, as it would by itself", () => {
    const html = grouped([group.cards[0]!]);
    expect(words(html)).toContain("Push 2 commits to otterflo/DEV-14-plan-comparison-copy?");
    expect(html.match(/data-approval-card="/g)).toHaveLength(1);
    expect(buttons(html)).toEqual(expect.arrayContaining(["Allow once", "Deny"]));
    expect(words(html)).not.toContain("Allow all");
  });
});

describe("one filled answer", () => {
  it("is the one for all where that answers every card, and each card's own where it doesn't", () => {
    const [push, other] = group.cards.filter((card) => card.tool === "git_push");
    expect(filled(grouped([push!, other!]))).toEqual(["Allow all 2 pushes"]);
    expect(filled(merges([ASK_TO_MERGE, { ...ASK_TO_MERGE, id: "ap-merge-2", input: { repo: "acme/web", number: 480 } }]))).toEqual(["Merge all 2"]);
    expect(filled(grouped(group.cards))).not.toContain("Allow all 2 pushes");
    expect(filled(grouped(group.cards))).toHaveLength(3);
  });

  it("no card says a key there: it works only inside its own", () => {
    expect(grouped(group.cards)).not.toContain("<kbd");
  });

  it("nothing can be answered offline, and the way to the task stays", () => {
    const item: AgentsGroupRow = { key: group.key, at: group.at, group };
    const html = app.drawn(createElement(ItemStateProvider, { value: { end: null, offline: true, open: { label: "Open the task", onOpen: () => undefined } } }, createElement(AgentsGroupView, { item, line: agentsInboxRows.line(item, LINE), handled: false, onAnswered: () => undefined })));
    expect(html.match(/<fieldset disabled=""/g)).toHaveLength(2);
    expect(words(html)).toContain("You're offline. Your answer needs a connection.");
    expect(html.slice(html.lastIndexOf("</fieldset>"))).toContain("Open the task");
  });
});

describe("pull requests ready to merge", () => {
  it("stand one under the other, and merge all at once", () => {
    const html = merges([ASK_TO_MERGE, { ...ASK_TO_MERGE, id: "ap-merge-2", input: { repo: "acme/web", number: 480 } }]);
    expect(words(html)).toContain("|Merge 2 pull requests?|#482, #480|");
    expect(html.match(/data-approval-card="/g)).toHaveLength(2);
    expect(buttons(html)).toContain("Merge all 2");
    expect(buttons(html).filter((label) => label === "Merge")).toHaveLength(2);
  });
});
