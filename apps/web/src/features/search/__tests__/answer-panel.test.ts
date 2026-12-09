import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { AnswerPanel } from "../answer-panel";
import type { AnswerSource } from "../answers-api";
import type { AnswerThread, AnswerTurn } from "../use-answer";

const source = (n: number, title: string): AnswerSource => ({
  n,
  kind: "file",
  title,
  path: `/Marketing/${title}`,
  nodeId: `node-${n}`,
  taskId: null,
  chatId: null,
  messageId: null,
  commentId: null,
  userId: null,
  teamId: null,
  status: null,
  passage: "Churn rose in March.",
  updatedAt: null,
});

const turn = (overrides: Partial<AnswerTurn>): AnswerTurn => ({
  key: 1,
  question: "why did churn rise?",
  answerId: "ans-1",
  sources: [source(1, "Churn model.md"), source(2, "Pricing.md"), source(3, "Unused.md")],
  text: "Churn rose after the price change [2], mostly in March [1][2].",
  status: "done",
  message: null,
  ...overrides,
});

function panel(thread: AnswerThread, running = false) {
  return renderToStaticMarkup(
    createElement(
      ShortcutScope,
      null,
      createElement(AnswerPanel, {
        thread,
        running,
        selected: null,
        opening: false,
        onSelectSource: () => undefined,
        onStop: () => undefined,
        onFollowUp: () => undefined,
        onOpenAsChat: () => undefined,
      }),
    ),
  );
}

describe("the answer in the palette", () => {
  it("cites its sources by number in the text, and lists the cited ones under it, once each, in the order cited", () => {
    const markup = panel({ query: "why did churn rise?", turns: [turn({})], notice: null });
    expect(markup.match(/aria-label="Source \d: [^"]*"/g)).toEqual([
      'aria-label="Source 2: Pricing.md"',
      'aria-label="Source 1: Churn model.md"',
      'aria-label="Source 2: Pricing.md"',
    ]);
    const chips = markup.slice(markup.indexOf('aria-label="Sources"'));
    expect(chips.indexOf("Pricing")).toBeLessThan(chips.indexOf("Churn model"));
    expect(chips).not.toContain("Unused");
    // Done: Open as chat keeps it, and a follow-up continues it.
    expect(markup).toContain("Open as chat");
    expect(markup).toContain('placeholder="Ask a follow-up"');
  });

  it("stops on Esc while it runs, before Esc closes the palette", () => {
    const markup = panel({ query: "why did churn rise?", turns: [turn({ status: "answering", text: "Churn rose" })], notice: null }, true);
    expect(markup).toMatch(/aria-keyshortcuts="Escape"[^>]*>Stop</);
    expect(markup).not.toContain("Open as chat");
  });
});
