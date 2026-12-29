import { createElement, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlanCard } from "@/features/chats/plan-card";
import { readPlanCard } from "@/features/chats/plan-text";
import { CardPageContext, type CardPage, type PartProps } from "@/features/chats/waiting-card";
import { GitPushBody } from "@/features/github/push-body";

/* What a person can point at on a card's own page in the Inbox: each step of a plan, each commit of a push. In a chat they are plain words. */

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const STEPS = ["Read the current pricing page", "Copy each plan's prices into the new template, and keep every one as it is today"];
const plan = readPlanCard({
  id: "ap-plan",
  runId: "run-1",
  tool: "propose_plan",
  title: "Approve the plan",
  input: {},
  requestedFor: ALEX,
  createdAt: "2026-12-09T10:00:00.000Z",
  status: "pending",
  plan: { summary: "Move the pricing page.", steps: STEPS, details: null, mode: "auto", answer: null },
})!;
const COMMITS = [
  { sha: "1a2b3c4d5e", subject: "Add the annual plan toggle" },
  { sha: "2b3c4d5e6f", subject: "" },
];

const pointable: CardPage = {
  Card: ({ children }) => createElement(Fragment, null, children),
  Answers: () => null,
  Part: ({ part, children }: PartProps) => createElement("div", { "data-part": `${part.kind}:${part.label}`, title: part.text }, children),
};
const drawn = (card: ReactNode, page: CardPage | null) => renderToStaticMarkup(createElement(CardPageContext.Provider, { value: page }, card));
const parts = (html: string) => [...html.matchAll(/data-part="([^"]*)"/g)].map((match) => match[1]!.replaceAll("&#x27;", "'"));

const planCard = createElement(PlanCard, { approval: plan, agentName: "Otterflo", viewerId: ALEX.userId, deciding: undefined, changing: false, onChangingChange: () => undefined, onDecide: () => undefined });
const push = createElement(GitPushBody, { push: { repo: "acme/web", branch: "annual", commits: COMMITS, commitCount: 2, files: [], fileCount: 1, forced: false } });

describe("the parts of a card's page", () => {
  it("lets a person point at each step of a plan", () => {
    expect(parts(drawn(planCard, pointable))).toEqual(["step:Read the current pricing page", "step:Copy each plan's prices into the…"]);
  });

  it("lets a person point at each commit of a push", () => {
    expect(parts(drawn(push, pointable))).toEqual(["commit:Add the annual plan toggle", "commit:2b3c4d5"]);
  });

  it("draws the same words in a chat, with nothing to point at", () => {
    const html = drawn(planCard, null) + drawn(push, null);
    expect(parts(html)).toEqual([]);
    for (const words of [STEPS[0]!, "Add the annual plan toggle"]) expect(html).toContain(words);
  });
});
