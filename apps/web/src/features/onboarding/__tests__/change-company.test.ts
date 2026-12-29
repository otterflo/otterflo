import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { onboardingApi } from "../api";
import { fixtureState } from "../fixtures";

afterEach(() => vi.restoreAllMocks());

describe("changing the company while setup is open", () => {
  it("sends what changes to the workspace's setup, and answers with the new state", async () => {
    const state = fixtureState();
    const request = vi.spyOn(api, "request").mockResolvedValue(state as never);

    // Null is a change of its own: the line and the logo go away. What is left out isn't sent.
    await expect(onboardingApi.changeCompany("ws-1", { shortName: "Acme", description: null, logo: null })).resolves.toBe(state);
    expect(request).toHaveBeenCalledExactlyOnceWith("PATCH", "/v1/workspaces/ws-1/onboarding/company", {
      shortName: "Acme",
      description: null,
      logo: null,
    });
  });
});
