import { describe, expect, it } from "vitest";
import type { MemorySuggestion } from "@/features/memory/types";
import { memoryCard, waitingCards } from "../waiting";

const suggestion: MemorySuggestion = {
  id: "s1",
  kind: "memory_suggestion",
  scope: "team",
  team: { id: "t", name: "Hearth & Co." },
  project: null,
  text: "Holiday drop emails go out before 9 a.m. Eastern.",
  factKind: "decision",
  since: "2026-12-08",
  replaces: null,
  source: null,
  asker: { person: { userId: "u", name: "Alex Morgan" }, agent: { id: "otterflo", name: "Otterflo" }, runId: "r" },
  from: "extraction",
  status: "pending",
  decidedBy: null,
  memoryId: null,
  createdAt: "2026-12-08T16:10:00.000Z",
  expiresAt: "2026-12-22T16:10:00.000Z",
  handledAt: null,
};

describe("memory suggestions on Home", () => {
  it("shows one as a card with Add and Not now", () => {
    const card = memoryCard(suggestion);
    expect(card.title).toBe("Otterflo suggests remembering for Hearth & Co.");
    expect(card.body).toBe("“Holiday drop emails go out before 9 a.m. Eastern.”");
    expect(card.actions.map((action) => action.label)).toEqual(["Add", "Not now"]);
  });

  it("counts only pending ones", () => {
    const { cards, total } = waitingCards({ inbox: [], instructions: [], memory: [suggestion, { ...suggestion, id: "s2", status: "added" }], otherCount: 0 });
    expect(cards.map((card) => card.key)).toEqual(["memory:s1"]);
    expect(total).toBe(1);
  });
});
