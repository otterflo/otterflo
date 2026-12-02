import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { isKeyProvider, keyCopy, keyError, keyProblem } from "../api-key";

describe("connecting with a pasted key", () => {
  it("takes a key only where there is no sign-in", () => {
    expect(isKeyProvider({ authMethods: ["api_key"] })).toBe(true);
    expect(isKeyProvider({ authMethods: ["oauth", "api_key"] })).toBe(false);
    expect(isKeyProvider({ authMethods: ["credentials"] })).toBe(false);
  });

  it("asks any provider for its key, by its name", () => {
    expect(keyCopy("Sample App")).toEqual({
      label: "API key",
      placeholder: "",
      hint: "A key you make in Sample App for Otterflo.",
      steps: ["Make a key", "Pick its access", "Paste it here"],
      kind: "a key you make for Otterflo",
    });
  });

  it("says what's wrong before the key goes anywhere", () => {
    expect(keyProblem("  ")).toBe("Paste the key.");
    expect(keyProblem("short_key")).toBe("Paste the whole key: it has no spaces.");
    expect(keyProblem("sample_0123 456789abcdef")).toBe("Paste the whole key: it has no spaces.");
    expect(keyProblem(" sample_0123456789abcdef ")).toBeNull();
  });

  it("puts a refusal about the key under it, and the rest on the dialog's line", () => {
    const refused = (status: number, reason: string, field?: string) => new ApiError("api", status, "invalid", "Sample App refused this key.", { error: { code: "invalid", message: "…", reason, ...(field ? { field } : {}) } });
    expect(keyError(refused(400, "key_rejected"))).toEqual({ field: "apiKey", message: "Sample App refused this key." });
    expect(keyError(refused(400, "key_not_supported")).field).toBe("apiKey");
    expect(keyError(refused(400, "other", "apiKey")).field).toBe("apiKey");
    expect(keyError(refused(409, "bound_in_workspace")).field).toBeNull();
    expect(keyError(refused(409, "owner_mismatch")).field).toBeNull();
    expect(keyError(new Error("offline"))).toEqual({ field: null, message: "offline" });
  });
});
