import { describe, expect, it } from "vitest";
import { ApiError, errorFromResponse } from "@/lib/http/errors";
import { consentFailure, oauthNext, readSignedQuery, signedQueryExpired } from "../consent-link";

const WEB = "https://app.acme.example";
const signed = (extra: Record<string, string> = {}) =>
  new URLSearchParams({ response_type: "code", client_id: "c-1", redirect_uri: "http://localhost:47312/callback", exp: "1900000000", sig: "abc", ...extra }).toString();

describe("the consent page's signed query", () => {
  it("reads the query as it is, with or without the question mark", () => {
    const query = signed({ scope: "workspace offline_access" });
    expect(readSignedQuery(`?${query}`)).toBe(query);
    expect(readSignedQuery(query)).toBe(query);
  });

  it("refuses an address without a client or a signature, or one too long", () => {
    expect(readSignedQuery("")).toBeNull();
    expect(readSignedQuery("?client_id=c-1")).toBeNull();
    expect(readSignedQuery("?sig=abc")).toBeNull();
    expect(readSignedQuery(`?${signed({ state: "x".repeat(9000) })}`)).toBeNull();
  });

  it("knows when Better Auth's 10 minutes are up", () => {
    const now = Date.UTC(2026, 10, 28, 12);
    expect(signedQueryExpired(signed({ exp: String(now / 1000 - 1) }), now)).toBe(true);
    expect(signedQueryExpired(signed({ exp: String(now / 1000 + 600) }), now)).toBe(false);
    expect(signedQueryExpired("client_id=c-1&sig=abc", now)).toBe(false);
  });
});

describe("Better Auth's answers", () => {
  it("comes back here for the consent step", () => {
    expect(oauthNext({ redirect: true, url: `${WEB}/authorize?${signed()}` }, WEB)).toEqual({ kind: "consent" });
    expect(oauthNext({ url: `/authorize?${signed()}` }, WEB)).toEqual({ kind: "consent" });
  });

  it("goes to the agent's callback, with its code or its error", () => {
    expect(oauthNext({ url: "http://localhost:47312/callback?code=k&state=s&iss=x" }, WEB)).toEqual({
      kind: "leave",
      url: "http://localhost:47312/callback?code=k&state=s&iss=x",
    });
    expect(oauthNext({ redirect_uri: "cursor://anysphere.cursor-mcp/oauth/callback?error=access_denied" }, WEB)).toEqual({
      kind: "leave",
      url: "cursor://anysphere.cursor-mcp/oauth/callback?error=access_denied",
    });
  });

  it("goes nowhere for an answer without an address, or a script address", () => {
    expect(oauthNext(undefined, WEB)).toBeNull();
    expect(oauthNext({ redirect: true }, WEB)).toBeNull();
    expect(oauthNext({ url: "javascript:alert(1)" }, WEB)).toBeNull();
    expect(oauthNext({ url: "vbscript:msgbox(1)" }, WEB)).toBeNull();
    expect(oauthNext({ url: "data:text/html,hi" }, WEB)).toBeNull();
  });
});

describe("why Allow didn't go through", () => {
  it("says the link expired when the signature no longer checks out", () => {
    expect(consentFailure(new ApiError("api", 400, "invalid", "400 Bad Request", { error: "invalid_signature" }))).toEqual({ kind: "expired" });
    expect(consentFailure(new ApiError("api", 401, "unauthorized", "401 Unauthorized", { error: "invalid_signature" }))).toEqual({ kind: "expired" });
    expect(consentFailure(new ApiError("api", 400, "invalid", "This sign-in expired. Start again from your agent."))).toEqual({ kind: "expired" });
  });

  it("sends a signed-out person back to signing in", () => {
    expect(consentFailure(new ApiError("api", 401, "unauthorized", "Sign in first."))).toEqual({ kind: "signed-out" });
  });

  it("shows Better Auth's and the API's own sentences, never a bare status", async () => {
    expect(
      consentFailure(
        new ApiError("api", 400, "invalid", "400 Bad Request", {
          error: "invalid_request",
          error_description: "Another sign-in started in this browser since. Start again from your agent.",
        }),
      ),
    ).toEqual({ kind: "message", message: "Another sign-in started in this browser since. Start again from your agent." });
    expect(consentFailure(new ApiError("api", 403, "forbidden", "You're not in this workspace."))).toEqual({
      kind: "message",
      message: "You're not in this workspace.",
    });
    const away = new Response("<html></html>", { status: 502, statusText: "Bad Gateway" });
    expect(consentFailure(await errorFromResponse("api", away))).toEqual({
      kind: "message",
      message: "Something went wrong. Try again.",
    });
    expect(consentFailure(new Error("boom"))).toEqual({ kind: "message", message: "Something went wrong. Try again." });
  });
});
