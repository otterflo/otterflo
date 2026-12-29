import { afterEach, describe, expect, it, vi } from "vitest";
import { pageAt } from "@/features/auth/__tests__/page-at";
import { queryKeys } from "@/lib/api/queries";
import { onboardingKeys } from "../api";
import { SignUpRoute } from "../sign-up-page";

const server = (signup = {}) => [
  [onboardingKeys.capabilities, { google: false, emailCodes: true, enrichment: false, includedModels: false, signup: { mode: "open", waitlistUrl: null, ...signup } }] as const,
  [queryKeys.authProviders, { google: true, microsoft: false }] as const,
];
const page = async (address: string) => (await pageAt(address, SignUpRoute, server())).text;

afterEach(() => vi.unstubAllGlobals());

describe("signing up", () => {
  it("is for a workspace of their own, when they were headed nowhere else", async () => {
    expect(await page("/sign-up")).toContain("Create your workspace Use your work email. We set up the rest.");
    expect(await page("/sign-up?redirect=%2Frunner")).toContain("Create your workspace");
  });

  it("is only an account for somebody with an invitation", async () => {
    expect(await page("/sign-up?redirect=%2Finvite%2Fabc123")).toContain("Create your account Use the address your invite went to.");
  });

  it("is only an account for somebody headed for a workspace, and says that they get there", async () => {
    expect(await page("/sign-up?redirect=%2Fw%2Facme%2Ftasks%2FMKT-12")).toContain("Create your account Then we take you to app.acme.example/w/acme.");
  });
});
