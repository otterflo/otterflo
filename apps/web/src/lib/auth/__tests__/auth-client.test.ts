import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "@/env";
import { sendCode, signInWithCode } from "@/features/onboarding/api";
import { installDesktopAuth } from "@/features/desktop/auth-fetch";
import { fakeBridge } from "@/features/desktop/__tests__/bridge.test";
import { authClient } from "../auth-client";
import { signOutHere } from "../sign-out";

interface Call {
  method: string;
  path: string;
  headers: Headers;
  credentials?: RequestCredentials;
}

/** Answers every call with nothing, and keeps what was asked. */
function recorder() {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    calls.push({ method: init?.method ?? "GET", path: url.pathname.replace("/api/auth", ""), headers: new Headers(init?.headers), credentials: init?.credentials });
    return new Response("{}", { headers: { "content-type": "application/json" } });
  });
  return { calls, fetchImpl };
}

afterEach(() => vi.unstubAllGlobals());

/** Every call the web app makes with this client, as it makes it. */
const CALLS: Array<[path: string, method: string, call: () => Promise<unknown>]> = [
  ["/sign-in/email", "POST", () => authClient.signIn.email({ email: "alex@acme.example", password: "a password" })],
  ["/sign-in/social", "POST", () => authClient.signIn.social({ provider: "google", callbackURL: "http://localhost/" })],
  ["/sign-in/email-otp", "POST", () => signInWithCode("alex@acme.example", "482113")],
  ["/email-otp/send-verification-otp", "POST", () => sendCode("alex@acme.example", "turnstile")],
  ["/sign-up/email", "POST", () => authClient.signUp.email({ name: "Alex Morgan", email: "alex@acme.example", password: "a password" })],
  ["/sign-out", "POST", () => authClient.signOut()],
  ["/list-accounts", "GET", () => authClient.listAccounts()],
  ["/link-social", "POST", () => authClient.linkSocial({ provider: "google", callbackURL: "http://localhost/" })],
  ["/unlink-account", "POST", () => authClient.unlinkAccount({ accountId: "a1" })],
  ["/update-user", "POST", () => authClient.updateUser({ name: "Alex Morgan" })],
  ["/request-password-reset", "POST", () => authClient.requestPasswordReset({ email: "alex@acme.example", redirectTo: "http://localhost/reset-password" })],
  ["/reset-password", "POST", () => authClient.resetPassword({ newPassword: "another password", token: "t" })],
  ["/change-password", "POST", () => authClient.changePassword({ currentPassword: "a password", newPassword: "another password", revokeOtherSessions: true })],
  ["/revoke-other-sessions", "POST", () => authClient.revokeOtherSessions()],
  ["/send-verification-email", "POST", () => authClient.sendVerificationEmail({ email: "alex@acme.example", callbackURL: "http://localhost/" })],
  ["/organization/set-active", "POST", () => authClient.organization.setActive({ organizationId: "w1" })],
  ["/organization/accept-invitation", "POST", () => authClient.organization.acceptInvitation({ invitationId: "i1" })],
  ["/organization/reject-invitation", "POST", () => authClient.organization.rejectInvitation({ invitationId: "i1" })],
];

describe("the sign-in client", () => {
  it.each(CALLS)("%s: in a browser with its cookie", async (path, method, call) => {
    const { calls, fetchImpl } = recorder();
    vi.stubGlobal("fetch", fetchImpl);
    await call();
    expect(calls[0]).toMatchObject({ path, method, credentials: "include" });
    expect(calls[0]!.headers.has("authorization")).toBe(false);
  });

  it.each(CALLS)("%s: in the Otterflo app with its account's token, although the app puts it in place after this file loaded", async (path, method, call) => {
    const { calls, fetchImpl } = recorder();
    const win = Object.assign(new EventTarget(), { fetch: fetchImpl, location: { href: "http://localhost/w/acme" } }) as unknown as Window;
    installDesktopAuth(fakeBridge({ authHeader: async () => "Bearer ofd_blake" }), env.apiUrl, win);
    vi.stubGlobal("fetch", win.fetch);
    await call();
    expect(calls[0]).toMatchObject({ path, method, credentials: "omit" });
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer ofd_blake");
  });

  it("keeps the header a call brings itself", async () => {
    const { calls, fetchImpl } = recorder();
    vi.stubGlobal("fetch", fetchImpl);
    await sendCode("alex@acme.example", "a-token");
    expect([...calls[0]!.headers.values()]).toContain("a-token");
  });

  it("says that Otterflo can't be reached when there is no connection, whatever the browser calls it", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Load failed");
    });
    await expect(authClient.signIn.email({ email: "alex@acme.example", password: "a password" })).rejects.toThrow("Can't reach Otterflo. Check your connection.");
    await expect(signInWithCode("alex@acme.example", "482113")).rejects.toThrow("Can't reach Otterflo. Check your connection.");
    await expect(authClient.signIn.social({ provider: "google", callbackURL: "http://localhost/" })).rejects.toThrow("Can't reach Otterflo. Check your connection.");
  });
});

describe("signing out from a page", () => {
  it("signs a browser out", async () => {
    const { calls, fetchImpl } = recorder();
    vi.stubGlobal("fetch", fetchImpl);
    await signOutHere();
    expect(calls.map((call) => call.path)).toEqual(["/sign-out"]);
  });

  it("never ends the Otterflo app's own session, which its drives sync with", async () => {
    const { calls, fetchImpl } = recorder();
    vi.stubGlobal("fetch", fetchImpl);
    vi.stubGlobal("window", { otterfloDesktop: fakeBridge() });
    await signOutHere();
    expect(calls).toEqual([]);
  });

  it("says why it didn't work", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ message: "Try again later." }), { status: 503, headers: { "content-type": "application/json" } }));
    await expect(signOutHere()).rejects.toThrow("Try again later.");
  });
});
