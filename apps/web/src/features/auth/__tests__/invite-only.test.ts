import { describe, expect, it } from "vitest";
import { INVITE_ONLY_CODE, isInviteOnly, readableUrl } from "../invite-only";
import { googleErrorMessage } from "../sign-in";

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

  it("leaves Google's other errors to the form, and says nothing when the person canceled", () => {
    expect(googleErrorMessage(undefined)).toBeUndefined();
    expect(googleErrorMessage("SIGNUP_INVITE_ONLY")).toBeUndefined();
    expect(googleErrorMessage("access_denied")).toBeUndefined();
    expect(googleErrorMessage("unable_to_create_user")).toBe("Google sign-in didn't finish. Try again, or use your email.");
  });
});
