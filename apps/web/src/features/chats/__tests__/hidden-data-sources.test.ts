import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/api/types";
import { approvalLabel } from "../approval-text";
import { HiddenAnswer } from "../hidden-line";
import { hiddenNames } from "../hidden-text";
import { applyRunEvents, emptyRunState } from "../run-state";
import { parseApproval, parseRunEvent } from "../run-types";
import { Written } from "../run-view";
import { sessionLog } from "../session/posts";

/*
 * Every hidden line names the data sources that hide it, not only the folders: the chat's lines,
 * a post in a run with posts, the session's log and the Inbox's label for a hidden card.
 */

const alex = { userId: "u-alex", name: "Alex Morgan" };

describe("hidden lines name their data sources", () => {
  it("in a hidden line, with or without folders", () => {
    const byDataSource = renderToStaticMarkup(createElement(HiddenAnswer, { sources: [], dataSources: ["Larkspur"] }));
    expect(byDataSource).toContain("Larkspur");
    expect(byDataSource).toContain("It read");
    const both = renderToStaticMarkup(createElement(HiddenAnswer, { sources: ["Finance"], dataSources: ["Larkspur"] }));
    expect(both).toContain("Finance");
    expect(both).toContain("Larkspur");
  });

  it("in a post hidden from the reader", () => {
    const post: Message = {
      id: "m-1",
      chatId: "chat-1",
      role: "assistant",
      content: "",
      attachments: [],
      author: { userId: alex.userId, agent: { id: "otterflo", name: "Otterflo" }, name: alex.name },
      createdAt: "2026-11-23T09:12:00.000Z",
      hidden: true,
      sources: [],
      dataSources: ["Larkspur"],
      source: "post",
    };
    const html = renderToStaticMarkup(createElement(Written, { message: post, time: null, onOpen: () => {} }));
    expect(html).toContain("Answer hidden");
    expect(html).toContain("Larkspur");
  });

  it("in the session's log and the Inbox's label for a hidden card", () => {
    const events = [
      ["message.completed", { messageId: "m-1", hidden: true, sources: [], dataSources: ["Larkspur"] }],
      ["approval.requested", { approval: { id: "a-1", runId: "run-1", requestedFor: alex, status: "pending", hidden: true, sources: ["Finance"], dataSources: ["Larkspur"] } }],
    ] as const;
    const state = applyRunEvents(
      emptyRunState("run-1"),
      events.map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })!),
    );
    const log = sessionLog(state, "Otterflo");
    expect(log).toContain("(hidden: used Larkspur)");
    expect(log).toContain("hidden, used Finance, Larkspur");
    expect(approvalLabel(parseApproval({ id: "a-1", requestedFor: alex, hidden: true, sources: [], dataSources: ["Larkspur"] })!)).toBe("Hidden: used Larkspur");
    expect(hiddenNames([], [])).toBe("");
  });
});
