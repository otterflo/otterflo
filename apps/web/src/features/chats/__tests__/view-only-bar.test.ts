import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AccessRequest } from "../access-requests";
import { ViewOnlyBar, viewOnlyWords } from "../view-only-bar";

/* What stands in the message box's place for someone who may only read a chat. */

const request: AccessRequest = {
  id: "req-1",
  chatId: "chat-1",
  requester: { userId: "u-blake", name: "Blake Parker", image: null },
  access: "reply",
  note: null,
  status: "open",
  createdAt: "2026-11-23T10:14:00.000Z",
  expiresAt: "2026-11-30T10:14:00.000Z",
  answeredBy: null,
  answeredAt: null,
  grantedAccess: null,
  answerNote: null,
};

describe("a chat shared to read", () => {
  it("says who shared it that way, and offers to ask them", () => {
    const markup = renderToStaticMarkup(createElement(ViewOnlyBar, { chatId: "chat-1", creatorName: "Dana Brooks" }));
    expect(markup).toContain("Dana shared this to read");
    expect(markup).toContain(">Ask to reply<");
    expect(markup).not.toContain("textarea");
  });

  it("shows the request that waits, until it is answered or taken back", () => {
    expect(viewOnlyWords("Dana Brooks", null)).toEqual({ words: "Dana shared this to read", open: null });
    expect(viewOnlyWords("Dana Brooks", request)).toEqual({ words: "Asked Dana to let you reply", open: request });
    expect(viewOnlyWords("Dana Brooks", { ...request, status: "denied" }).open).toBeNull();
  });

  it("knows no name for someone who has left", () => {
    expect(viewOnlyWords(null, null).words).toBe("Its creator shared this to read");
    expect(viewOnlyWords("  ", request).words).toBe("Asked its creator to let you reply");
  });
});
