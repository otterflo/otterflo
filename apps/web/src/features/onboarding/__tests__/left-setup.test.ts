import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceSummary } from "@/lib/api/types";
import { ApiError } from "@/lib/http/errors";
import { rememberWorkspace } from "@/features/workspaces/last-workspace";
import { onboardingApi } from "../api";
import { goesOnWithSetup } from "../left-setup";
import type { OnboardingResume, StatePosition } from "../types";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const acme = { id: "w1", name: "Acme", slug: "acme", role: "owner" } as WorkspaceSummary;
const owner = { workspaces: [acme] };
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const left = (step: StatePosition, days: number) =>
  ({ onboarding: { workspaceId: "w1", step, createdAt: new Date(NOW - days * DAY).toISOString() } }) as unknown as OnboardingResume;

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a setup that was left in the middle", () => {
  it("goes on from the start page, at any step", async () => {
    for (const step of ["company", "teams", "people", "tools", "first_result"] as const) {
      vi.spyOn(onboardingApi, "resume").mockResolvedValue(left(step, 1));
      expect(await goesOnWithSetup(client(), owner, NOW), step).toBe(true);
    }
  });

  it("doesn't once it is finished, a week old, or there is none", async () => {
    const resume = vi.spyOn(onboardingApi, "resume");
    resume.mockResolvedValue(left("finished", 0));
    expect(await goesOnWithSetup(client(), owner, NOW)).toBe(false);
    resume.mockResolvedValue(left("teams", 8));
    expect(await goesOnWithSetup(client(), owner, NOW)).toBe(false);
    resume.mockResolvedValue({ onboarding: null } as OnboardingResume);
    expect(await goesOnWithSetup(client(), owner, NOW)).toBe(false);
  });

  it("isn't asked about by somebody who works in a workspace here already", async () => {
    const resume = vi.spyOn(onboardingApi, "resume").mockResolvedValue(left("teams", 1));
    rememberWorkspace("w1");
    expect(await goesOnWithSetup(client(), owner, NOW)).toBe(false);
    expect(resume).not.toHaveBeenCalled();
    // Another person's, from before they signed in here.
    rememberWorkspace("w9");
    expect(await goesOnWithSetup(client(), owner, NOW)).toBe(true);
  });

  it("opens the workspace when the server can't say, or has no setup", async () => {
    const resume = vi.spyOn(onboardingApi, "resume");
    resume.mockRejectedValue(new ApiError("api", 404, "not_found", "Not found."));
    expect(await goesOnWithSetup(client(), owner, NOW)).toBe(false);
    resume.mockRejectedValue(new ApiError("api", 500, "internal", "Broken."));
    expect(await goesOnWithSetup(client(), owner, NOW)).toBe(false);
  });
});
