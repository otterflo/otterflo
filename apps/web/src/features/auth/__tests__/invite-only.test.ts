import { describe, expect, it } from "vitest";
import { INVITE_ONLY_CODE, isInviteOnly, readableUrl } from "../invite-only";
import { returnedSignInError, signInErrorMessage } from "../sign-in";

describe("the invite-only refusal", () => {
  it("is Better Auth's code, on an error or a Google sign-in's ?error=", () => {
    expect(isInviteOnly({ code: INVITE_ONLY_CODE, message: "Otterflo is invite-only for now." })).toBe(true);
    expect(isInviteOnly("SIGNUP_INVITE_ONLY")).toBe(true);
    expect(isInviteOnly("signup_invite_only")).toBe(true);
    expect(isInviteOnly({ code: "USER_ALREADY_EXISTS" })).toBe(false);
    expect(isInviteOnly(undefined)).toBe(false);
    expect(isInviteOnly(new Error("network"))).toBe(false);
  });

  it("names the waitlist as people read it", () => {
    expect(readableUrl("https://otterflo.example/waitlist/")).toBe("otterflo.example/waitlist");
    expect(readableUrl("http://acme.example")).toBe("acme.example");
  });

  it("leaves Google's and Microsoft's other errors to the form, and says nothing when the person canceled", () => {
    expect(signInErrorMessage(undefined)).toBeUndefined();
    expect(signInErrorMessage("SIGNUP_INVITE_ONLY", "microsoft")).toBeUndefined();
    expect(signInErrorMessage("access_denied", "google")).toBeUndefined();
    expect(signInErrorMessage("unable_to_create_user", "google")).toBe("Google sign-in didn't finish. Try again, or use your email.");
    expect(signInErrorMessage("unable_to_create_user", "microsoft")).toBe("Microsoft sign-in didn't finish. Try again, or use your email.");
    expect(signInErrorMessage("unable_to_create_user")).toBe("That sign-in didn't finish. Try again, or use your email.");
  });

  it("asks for an email code when Microsoft didn't prove the address", () => {
    expect(signInErrorMessage("account_not_linked", "microsoft")).toBe(
      "An Otterflo account already uses this email, and Microsoft didn't confirm the address is yours. Sign in with an email code first, then connect Microsoft in Settings › Account.",
    );
    expect(signInErrorMessage("email_not_verified", "microsoft")).toBe(
      "Microsoft didn't confirm your email address. Sign in with an email code to confirm it, then connect Microsoft in Settings › Account.",
    );
  });

  it("reads the message from a page's own query string", () => {
    expect(returnedSignInError("?code=abc&error=account_not_linked&via=microsoft")).toMatch(/^An Otterflo account already uses this email, and Microsoft/);
    expect(returnedSignInError("?error=account_not_linked&via=github")).toMatch(/the provider didn't confirm/);
    expect(returnedSignInError("?code=abc")).toBeUndefined();
  });
});
