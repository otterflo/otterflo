import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KbdPlatformProvider } from "@otterflo/ui/components/kbd";
import { ReturnView } from "../connected-page";
import { adminLinkLabel, connectEnding, returnPage } from "../endings";
import type { ConnectFlow } from "../types";

const CONTEXT = { viewerId: "user-alex", workspaceName: "Acme" };
const failed = (error: ConnectFlow["error"], status: ConnectFlow["status"] = "failed") => ({ status, error });

describe("the sign-in tab that stays open (W150)", () => {
  it("names the provider and the ending, and goes back to the workspace's Settings › Plugins", () => {
    expect(returnPage("?flow=f1&status=connected&provider=linkedin&name=LinkedIn&workspace=acme")).toEqual({
      kind: "connected",
      provider: "linkedin",
      title: "LinkedIn is connected",
      line: "Otterflo has it. You can close this tab.",
      back: "/w/acme/settings/plugins",
    });
    expect(returnPage("?flow=f1&status=failed&provider=linkedin&name=LinkedIn&workspace=acme")).toMatchObject({
      kind: "failed",
      title: "LinkedIn didn’t connect",
      line: "Nothing was saved. Try again in Otterflo.",
    });
    for (const status of ["expired", "canceled"]) expect(returnPage(`?status=${status}&provider=gmail&name=Gmail`).kind).toBe("failed");
  });

  it("shows only words from the address it can trust as words, and goes home without a workspace", () => {
    expect(returnPage("?status=connected&provider=google-analytics")).toMatchObject({ provider: "google-analytics", title: "Google Analytics is connected", back: "/" });
    expect(returnPage("?status=connected&provider=../x&name=<b>x</b>&workspace=../../evil")).toMatchObject({ provider: null, title: "The account is connected", back: "/" });
    expect(returnPage("?flow=f1&status=pending")).toMatchObject({ kind: "unknown", line: "You can close this tab. Otterflo has it from here." });
    expect(returnPage("")).toMatchObject({ kind: "unknown", back: "/" });
  });

  it("draws the provider, the ending's mark and Otterflo, with the way back and ⌘W", () => {
    const html = (search: string) =>
      renderToStaticMarkup(createElement(KbdPlatformProvider, { platform: "mac" }, createElement(ReturnView, { page: returnPage(search) })));
    const connected = html("?status=connected&provider=linkedin&name=LinkedIn&workspace=acme");
    expect(connected).toContain("LinkedIn is connected");
    expect(connected).toContain('data-provider="linkedin"');
    expect(connected).toContain("bg-success");
    expect(connected).toContain('href="/w/acme/settings/plugins"');
    expect(connected).toContain("⌘W closes it");
    expect(connected).toContain('aria-label="Otterflo"');
    const error = html("?status=failed&provider=linkedin&name=LinkedIn&workspace=acme");
    expect(error).toContain("LinkedIn didn’t connect");
    expect(error).toContain("border-destructive");
    const windows = renderToStaticMarkup(createElement(KbdPlatformProvider, { platform: "other" }, createElement(ReturnView, { page: returnPage("?status=connected&provider=gmail&name=Gmail") })));
    expect(windows).toContain("Ctrl W closes it");
  });
});

describe("the connect dialog's endings (W151, suggested)", () => {
  it("names a cancel at the provider, with Try again", () => {
    expect(connectEnding(failed({ code: "access_denied", message: "You said no at the provider." }), "LinkedIn", CONTEXT)).toEqual({
      badge: "canceled",
      title: "You canceled at LinkedIn",
      line: "Nothing was saved.",
      tryAgain: true,
      seeAccount: null,
    });
  });

  it("names a sign-in that timed out", () => {
    expect(connectEnding(failed(null, "expired"), "LinkedIn", CONTEXT)).toMatchObject({ badge: "expired", title: "The sign-in timed out", line: "It waited 30 minutes. Nothing was saved.", tryAgain: true });
    expect(connectEnding(failed({ code: "state_expired", message: "Too long." }), "LinkedIn", CONTEXT).badge).toBe("expired");
  });

  it("offers the account already connected here, never Try again", () => {
    const workspaces = connectEnding(
      failed({ code: "bound_in_workspace", message: "…", signedInAs: "hello@acme.example", account: { id: "acc-1", handle: "hello@acme.example", owner: { kind: "workspace" } } }),
      "Gmail",
      CONTEXT,
    );
    expect(workspaces).toEqual({
      badge: "already",
      title: "Already connected here",
      line: "hello@acme.example is Acme’s account in this workspace.",
      tryAgain: false,
      seeAccount: { id: "acc-1", handle: "hello@acme.example" },
    });
    const yours = connectEnding(
      failed({ code: "bound_in_workspace", message: "…", account: { id: "acc-2", handle: "alex@acme.example", owner: { kind: "person", userId: "user-alex", name: "Alex Morgan" } } }),
      "Gmail",
      CONTEXT,
    );
    expect(yours.line).toBe("alex@acme.example is your own account in this workspace.");
    const sams = connectEnding(
      failed({ code: "bound_in_workspace", message: "…", account: { id: "acc-3", handle: "sam@acme.example", owner: { kind: "person", userId: "user-sam", name: "Sam Taylor" } } }),
      "Gmail",
      CONTEXT,
    );
    expect(sams.line).toBe("sam@acme.example is Sam’s own account in this workspace.");
    // Not one the person may open: named, with Close only.
    const hidden = connectEnding(failed({ code: "bound_in_workspace", message: "…", signedInAs: "sam@acme.example", account: null }), "Gmail", CONTEXT);
    expect(hidden).toMatchObject({ line: "sam@acme.example is already connected in this workspace.", tryAgain: false, seeAccount: null });
  });

  it("says which account a reconnect needs, with Try again", () => {
    expect(
      connectEnding(failed({ code: "wrong_account", message: "…", signedInAs: "sam@acme.example", expected: "hello@acme.example" }), "Gmail", CONTEXT),
    ).toEqual({
      badge: "different",
      title: "That’s a different account",
      line: "You signed in as sam@acme.example. Reconnect needs hello@acme.example.",
      tryAgain: true,
      seeAccount: null,
    });
    // An older answer without the two accounts keeps its sentence.
    expect(connectEnding(failed({ code: "wrong_account", message: "You signed in as bob@acme.example, not hello@acme.example." }), "Gmail", CONTEXT).line).toBe(
      "You signed in as bob@acme.example, not hello@acme.example.",
    );
  });

  it("gives the link for the organization's admin when Microsoft asks for their approval", () => {
    const link = "https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=otterflo&state=abc";
    expect(connectEnding(failed({ code: "admin_consent_required", message: "Your organization's admin must approve Otterflo first.", adminConsentUrl: link }), "Microsoft", CONTEXT)).toEqual({
      badge: "admin",
      title: "Your admin must approve Otterflo",
      line: "Microsoft lets only your organization’s admin allow Otterflo. Send them this link, then try again.",
      tryAgain: true,
      seeAccount: null,
      adminLink: link,
    });
    // No link (or one that isn't https): it says who to ask, and offers no link.
    for (const adminConsentUrl of [null, undefined, "http://login.microsoftonline.com/x", "javascript:alert(1)"]) {
      const ending = connectEnding(failed({ code: "admin_consent_required", message: "…", adminConsentUrl }), "Microsoft", CONTEXT);
      expect(ending).toMatchObject({ badge: "admin", adminLink: null, line: "Ask your organization’s admin to approve Otterflo in Microsoft, then try again." });
    }
    expect(adminLinkLabel(link)).toBe("login.microsoftonline.com/organizations/v2.0/adminconsent");
  });

  it("keeps a plain ending for anything else", () => {
    expect(connectEnding(failed({ code: "exchange_failed", message: "The provider didn't finish the sign-in. Try again." }), "Slack", CONTEXT)).toEqual({
      badge: "failed",
      title: "Slack didn’t connect",
      line: "The provider didn't finish the sign-in. Try again.",
      tryAgain: true,
      seeAccount: null,
    });
  });
});
