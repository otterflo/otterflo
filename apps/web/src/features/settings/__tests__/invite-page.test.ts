import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageAt } from "@/features/auth/__tests__/page-at";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/http/errors";
import { InvitePage, loadInvite, ReadyCard } from "../invite-page";
import type { InvitePreview } from "../invite";

vi.mock("@/lib/api", () => ({ api: { request: vi.fn() } }));

function buttonTag(html: string, label: string): string {
  const tags = html.split("<button").slice(1).map((part) => `<button${part}`);
  const match = tags.find((tag) => tag.slice(0, tag.indexOf("</button>")).includes(label));
  if (!match) throw new Error(`no button "${label}" in ${html}`);
  return match.slice(0, match.indexOf(">") + 1);
}

const preview: InvitePreview = {
  id: "inv_1",
  status: "pending",
  expiresAt: null,
  role: "member",
  workspace: { id: "ws_1", name: "Acme" },
  invitedBy: { name: "Alex Morgan" },
  forYou: true,
  alreadyMember: false,
};

describe("ReadyCard", () => {
  it("gives Decline the ⌘⌫ chip and Accept the ⌘↵ one", () => {
    const html = renderToStaticMarkup(
      createElement(ReadyCard, { preview, accepting: false, declining: false, onAccept: () => {}, onDecline: () => {} }),
    );
    expect(buttonTag(html, "Decline")).toMatch(/aria-keyshortcuts="[^"]*Backspace"/);
    expect(buttonTag(html, "Accept and join")).toMatch(/aria-keyshortcuts="[^"]*Enter"/);
  });

  it("keeps a long team name on one line, and says it whole in a tooltip", () => {
    const name = "Partnerships, Sponsorships and Community Outreach for the Region";
    const teams = [{ id: "t1", name, color: "magenta" as const, icon: "megaphone" }];
    const html = renderToStaticMarkup(
      createElement(ReadyCard, { preview: { ...preview, teams }, accepting: false, declining: false, onAccept: () => {}, onDecline: () => {} }),
    );
    expect(html).toMatch(new RegExp(`<span title="${name}" class="[^"]*max-w-full[^"]*">.*?<span class="truncate">${name}</span>`));
  });
});

describe("the invitation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows names with an emoji whole, in the workspace's square and in the line under the title", async () => {
    const me = { user: { id: "u1", name: "Sam Taylor", email: "sam@acme.example" }, workspaces: [] };
    const invite = { preview: { ...preview, workspace: { id: "ws_1", name: "🦦" }, invitedBy: { name: "🌊 Alex" } }, problem: null };
    const { text } = await pageAt("/invite/inv_1", InvitePage, [
      [["me"], me],
      [["invitations", undefined, "preview", "u1"], invite],
    ]);
    expect(text).toContain("🦦 Join 🦦 🌊 Alex invited you");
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
