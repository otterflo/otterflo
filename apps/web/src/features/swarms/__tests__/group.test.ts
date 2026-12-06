import { describe, expect, it } from "vitest";
import type { Approval } from "@/features/chats/run-types";
import { parseActiveRuns } from "@/features/runs/api";
import { ALEX, ASK_PERSON, ASK_TO_MERGE, ASK_TO_MERGE_BLOCKED, IN_FLIGHT, INBOX_CARDS, SAM } from "../fixtures";
import { allowAllCards, inFlightSections, inLeadGroup, isDecisionCard, isStartCard, leadGroups, mergeAllCards, runsByPlace } from "../group";
import { groupSummary } from "../inbox-rows";
import { parseInFlightRaw } from "../parse";
import { placesLine } from "../words";

const LEAD_B = { runId: "run-other-lead", connectionId: null, agent: { id: "opencode", name: "OpenCode" }, kind: "chat", chatId: "chat-2", taskId: null, title: null };

describe("the Inbox's group per lead", () => {
  it("puts each lead's agents' cards together, oldest first, newest group first", () => {
    const groups = leadGroups([
      ...INBOX_CARDS,
      { ...INBOX_CARDS[0]!, id: "ap-b", runId: "run-b1", createdAt: "2026-12-06T11:00:00.000Z", lead: LEAD_B },
    ]);
    expect(groups.map((group) => group.key)).toEqual(["agents:run-other-lead", "agents:run-lead"]);
    const lead = groups[1]!;
    expect(lead.cards.map((card) => card.id)).toEqual(["ap-push-1", "ap-push-2", "ap-merge"]);
    expect(lead.at).toBe("2026-12-06T10:04:00.000Z");
    // Three cards, from three of its agents.
    expect(lead.agents).toBe(3);
    expect(lead.person).toEqual(ALEX);
    expect(groupSummary(lead.cards)).toBe("2 pushes · 1 merge");
  });

  it("leaves out cards no lead's agent asked, and cards answered already", () => {
    expect(inLeadGroup(INBOX_CARDS[3]!)).toBe(false);
    expect(inLeadGroup({ ...INBOX_CARDS[0]!, status: "allowed" })).toBe(false);
    expect(leadGroups([INBOX_CARDS[3]!, { ...INBOX_CARDS[0]!, status: "denied" }])).toEqual([]);
    // A local agent's swarm has no lead run: its connection groups it.
    const local = leadGroups([{ ...INBOX_CARDS[0]!, lead: { ...LEAD_B, runId: null, connectionId: "conn-1" } }]);
    expect(local[0]!.key).toBe("agents:connection:conn-1");
  });

  it("offers Allow all for two or more pushes the person can allow, and for git_push only", () => {
    const group = leadGroups(INBOX_CARDS)[0]!;
    expect(allowAllCards(group, ALEX.userId).map((card) => card.id)).toEqual(["ap-push-1", "ap-push-2"]);
    // Someone else's cards are theirs to answer.
    expect(allowAllCards(group, SAM.userId)).toEqual([]);
    // A push whose input was cut can't be allowed, so one push is left: no Allow all.
    const cut = { ...group, cards: group.cards.map((card) => (card.id === "ap-push-2" ? { ...card, inputTruncated: true } : card)) };
    expect(allowAllCards(cut, ALEX.userId)).toEqual([]);
    // Never for other tools.
    const writes = { ...group, cards: group.cards.map((card) => ({ ...card, tool: "write_file" })) };
    expect(allowAllCards(writes, ALEX.userId)).toEqual([]);
  });

  it("offers Merge all for two or more merge cards that can merge now", () => {
    const second: Approval = { ...ASK_TO_MERGE, id: "ap-merge-2", input: { repo: "acme/web", number: 480, headSha: "1a2b3c4" } };
    expect(mergeAllCards([ASK_TO_MERGE, second], ALEX.userId).map((card) => card.id)).toEqual(["ap-merge", "ap-merge-2"]);
    expect(mergeAllCards([ASK_TO_MERGE, ASK_TO_MERGE_BLOCKED], ALEX.userId)).toEqual([]);
    expect(mergeAllCards([ASK_TO_MERGE, { ...second, pullRequest: { title: "x", state: "merged" } }], ALEX.userId)).toEqual([]);
    expect(mergeAllCards([ASK_TO_MERGE, second], SAM.userId)).toEqual([]);
  });

  it("knows decision cards and start cards", () => {
    expect(isDecisionCard(ASK_PERSON)).toBe(true);
    expect(isDecisionCard({ tool: "otterflo:ask_to_merge" })).toBe(true);
    expect(isDecisionCard({ tool: "git_push" })).toBe(false);
    expect(isStartCard({ tool: "start_helpers" })).toBe(true);
  });
});

describe("In flight's sections", () => {
  it("lists every open card oldest first, the leads, the pull requests, and the runs by place", () => {
    const sections = inFlightSections(parseInFlightRaw(IN_FLIGHT), { cards: [], runs: [] });
    expect(sections.complete).toBe(true);
    expect(sections.needsYou.map((card) => card.id)).toEqual(["ap-write", "ap-ask", "ap-push-1"]);
    expect(sections.leads.map((lead) => lead.swarmId)).toEqual(["swarm-1"]);
    expect(sections.pullRequests.map((pr) => pr.number)).toEqual([482, 480]);
    expect(sections.places.map((group) => [group.name, group.count])).toEqual([
      ["Otterflo cloud", 2],
      ["Alex's MacBook Pro", 1],
    ]);
    expect(placesLine(sections.places)).toBe("2 in Otterflo cloud, 1 on Alex's MacBook Pro");
  });

  it("leaves answered cards out", () => {
    const raw = parseInFlightRaw({ ...IN_FLIGHT, cards: [{ ...ASK_PERSON, status: "allowed" }] });
    expect(inFlightSections(raw, { cards: [], runs: [] }).needsYou).toEqual([]);
  });

  it("on a server without In flight, takes the cards and runs it has, and waits for the rest", () => {
    const runs = parseActiveRuns(IN_FLIGHT.runs);
    const sections = inFlightSections(null, { cards: [{ ...ASK_TO_MERGE, createdAt: "2026-12-06T10:05:00.000Z" }, ASK_PERSON], runs });
    expect(sections.complete).toBe(false);
    expect(sections.needsYou.map((card) => card.id)).toEqual(["ap-ask", "ap-merge"]);
    expect(sections.leads).toEqual([]);
    expect(sections.pullRequests).toEqual([]);
    expect(runsByPlace(runs).map((group) => group.count)).toEqual([2, 1]);
  });
});
