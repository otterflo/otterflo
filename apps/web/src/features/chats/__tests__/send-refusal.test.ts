import { QueryClient } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Chat, PostMessageInput } from "@/lib/api/types";
import { ApiError } from "@/lib/http/errors";
import { emptyRunState } from "../run-state";
import type { Run } from "../run-types";
import { postChatMessage, type SendApi, type SendContext } from "../send";
import { resendText, SendRefusalNote, sendRefusalOf } from "../send-refusal";

// Sam's message, refused because his address isn't verified yet (bug-sam-send-silent-403).
const unverified = () =>
  new ApiError("api", 403, "email_unverified", "Verify your email address to use Otterflo Cloud's models, or add your own model key in Settings.");

const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

describe("a refused message, said in place", () => {
  it("says what to do about an address that isn't verified, and offers to send the email again", () => {
    const refusal = sendRefusalOf(unverified());
    expect(refusal).toEqual({ kind: "unverified", text: "Verify your email to use agents." });
    const html = renderToStaticMarkup(createElement(SendRefusalNote, { refusal, email: "sam@acme.example", onDismiss: () => undefined }));
    expect(html).toContain('role="alert"');
    expect(textOf(html)).toContain("Verify your email to use agents. Resend the email.");
  });

  it("says any other refusal in the API's words, or asks to try again", () => {
    const other = sendRefusalOf(new ApiError("api", 403, "forbidden", "You can read this chat, not reply."));
    expect(other).toEqual({ kind: "other", text: "Couldn't send it: You can read this chat, not reply." });
    expect(sendRefusalOf(null)).toEqual({ kind: "other", text: "Couldn't send it. Try again." });
    const html = renderToStaticMarkup(createElement(SendRefusalNote, { refusal: other, email: "sam@acme.example", onDismiss: () => undefined }));
    expect(textOf(html)).toContain("Couldn't send it: You can read this chat, not reply.");
    expect(textOf(html)).not.toContain("Resend");
  });

  it("says where the email went, or why it didn't", () => {
    expect(resendText({ state: "idle" }, "sam@acme.example")).toBeNull();
    expect(resendText({ state: "sent" }, "sam@acme.example")).toBe("Sent to sam@acme.example. Open the link in it, then send your message again.");
    expect(resendText({ state: "failed", text: "Too many codes went to this address. Try again in 60 minutes." }, "sam@acme.example")).toBe(
      "Too many codes went to this address. Try again in 60 minutes.",
    );
  });
});

describe("a new chat whose first message is refused", () => {
  it("is named to the panel, so sending again goes to it and not to yet another new chat", async () => {
    const chat: Chat = {
      id: "chat-new",
      workspaceId: "ws-acme",
      title: "Reply with just the word OK.",
      createdBy: "u_sam",
      createdAt: "2026-12-07T09:00:00.000Z",
      updatedAt: "2026-12-07T09:00:00.000Z",
    };
    const api = {
      createChat: vi.fn(async () => chat),
      postMessage: vi.fn(async (_chatId: string, _input: PostMessageInput) => {
        throw unverified();
      }),
      listChats: vi.fn(async () => [chat]),
      listMessages: vi.fn(async () => []),
      getRun: vi.fn(async (runId: string) => ({ id: runId, status: "finished" }) as Run),
    } satisfies SendApi;
    const context: SendContext = {
      workspaceId: "ws-acme",
      queryClient: new QueryClient(),
      store: { seed: vi.fn(), follow: vi.fn(), getRun: vi.fn((runId: string) => emptyRunState(runId)) },
      me: { userId: "u_sam", name: "Sam Taylor" },
      agentName: "Otterflo",
      api,
    };
    const made = vi.fn();
    await expect(postChatMessage(context, null, { content: "Reply with just the word OK.", attachments: [], agent: { id: "otterflo" } }, made)).rejects.toMatchObject({
      code: "email_unverified",
    });
    expect(made).toHaveBeenCalledWith("chat-new");
    // An existing chat makes none.
    made.mockClear();
    await expect(postChatMessage(context, "chat-new", { content: "Again", attachments: [], agent: { id: "otterflo" } }, made)).rejects.toThrow();
    expect(made).not.toHaveBeenCalled();
  });
});
