import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/http/errors";
import { loadInvite, ReadyCard } from "../invite-page";
import type { InvitePreview } from "../invite";

vi.mock("@/lib/api", () => ({ api: { request: vi.fn() } }));

function buttonTag(html: string, label: string): string {
  const tags = html.split("<button").slice(1).map((part) => `<button${part}`);
  const match = tags.find((tag) => tag.slice(0, tag.indexOf("</button>")).includes(label));
  if (!match) throw new Error(`no button "${label}" in ${html}`);
  return match.slice(0, match.indexOf(">") + 1);
}

describe("ReadyCard", () => {
  it("gives Decline the ⌘⌫ chip and Accept the ⌘↵ one", () => {
    const preview: InvitePreview = {
      id: "inv_1",
      status: "pending",
      expiresAt: null,
      role: "member",
      workspace: { id: "ws_1", name: "Northwind" },
      invitedBy: { name: "Alex Morgan" },
      forYou: true,
      alreadyMember: false,
    };
    const html = renderToStaticMarkup(
      createElement(ReadyCard, { preview, accepting: false, declining: false, onAccept: () => {}, onDecline: () => {} }),
    );
    expect(buttonTag(html, "Decline")).toMatch(/aria-keyshortcuts="[^"]*Backspace"/);
    expect(buttonTag(html, "Accept and join")).toMatch(/aria-keyshortcuts="[^"]*Enter"/);
  });
});


describe("loadInvite", () => {
  const request = vi.mocked(api.request);

  it("reads the preview from the API alone", async () => {
    const preview = { id: "inv_1", status: "pending" };
    request.mockResolvedValueOnce(preview);
    await expect(loadInvite("inv_1")).resolves.toEqual({ preview, problem: null });
    expect(request).toHaveBeenLastCalledWith("GET", "/v1/invitations/inv_1");
  });

  it("tells an unknown invite, too many tries and other failures apart", async () => {
    request.mockRejectedValueOnce(new ApiError("api", 404, "not_found", "Not found"));
    await expect(loadInvite("nope")).resolves.toEqual({ preview: null, problem: { kind: "not_found" } });
    request.mockRejectedValueOnce(new ApiError("api", 429, "rate_limited", "Slow down"));
    await expect(loadInvite("inv_1")).resolves.toMatchObject({ problem: { kind: "rate_limited" } });
    request.mockRejectedValueOnce(new ApiError("api", 0, "network_error", "Can't reach Otterflo. Check your connection."));
    await expect(loadInvite("inv_1")).resolves.toEqual({
      preview: null,
      problem: { kind: "failed", message: "Can't reach Otterflo. Check your connection." },
    });
  });
});
