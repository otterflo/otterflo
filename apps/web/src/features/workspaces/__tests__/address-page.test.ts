import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageAt } from "@/features/auth/__tests__/page-at";
import { onboardingKeys } from "@/features/onboarding/api";
import { queryKeys } from "@/lib/api/queries";
import { WorkspaceAddressPage } from "../address-page";
import type { JoinRequestStatus } from "../api";
import type { WorkspaceGate } from "../gate";

const acme = { id: "w1", name: "Acme", slug: "acme", role: "member" };
const person = (name: string, workspaces: object[] = [acme]) => [queryKeys.me, { user: { id: "u1", name, email: "sam@acme.example", image: null }, workspaces }] as const;
const setup = (workspaces: object[] = []) => [onboardingKeys.resume, { person: {}, lookup: null, onboarding: null, joinable: { domain: "acme.example", workspaces } }] as const;
const open = { id: "w2", name: "Northwind Labs", slug: "northwind", members: 12 };

const outsider = (status?: JoinRequestStatus): Exclude<WorkspaceGate, { kind: "member" }> => ({
  kind: "outsider",
  address: { slug: "northwind", currentSlug: "northwind", member: false, workspace: null, joinRequest: status ? { id: "r1", status, createdAt: "", expiresAt: "", answeredAt: null } : null },
});
const page = (gate: Exclude<WorkspaceGate, { kind: "member" }>, ...answers: Array<readonly [readonly unknown[], unknown]>) =>
  pageAt("/w/northwind", () => createElement(WorkspaceAddressPage, { gate }), answers);

afterEach(() => vi.unstubAllGlobals());

describe("a workspace's address, for somebody who isn't in it", () => {
  it("asks to join, and says nothing about the workspace but its address", async () => {
    const { text, html } = await page(outsider(), person("Sam Taylor"), setup());
    expect(text).toContain("app.acme.example/w/northwind You're not a member of this workspace.");
    expect(text).toContain("Ask to join");
    expect(text).toContain("Go to your workspaces");
    expect(text).toContain("Signed in as sam@acme.example");
    expect(html).not.toContain("Your name");
  });

  it("asks for a name first when they have none: the others see it", async () => {
    expect((await page(outsider(), person(""), setup())).text).toMatch(/Your name.*Ask to join/);
    expect((await page(outsider("pending"), person(""), setup())).text).not.toContain("Your name");
  });

  it("says where a request is", async () => {
    const pending = (await page(outsider("pending"), person("Sam Taylor"), setup())).text;
    expect(pending).toContain("Request sent");
    expect(pending).toContain("You'll get an email when they let you in");
    expect(pending).not.toContain("Ask to join");
    expect((await page(outsider("denied"), person("Sam Taylor"), setup())).text).toContain("Your request to join was declined.");
  });

  it("lets them join at once when their work address does", async () => {
    const { text } = await page(outsider("pending"), person("Sam Taylor"), setup([open]));
    expect(text).toContain("Join Northwind Labs Anyone with an @acme.example address can join.");
    expect(text).not.toContain("Request sent");
    // Only the workspace of this address: another one that would let them in isn't offered here.
    expect((await page(outsider(), person("Sam Taylor"), setup([{ ...open, slug: "tidewater" }]))).text).not.toContain("Northwind Labs");
  });

  it("waits until it knows which of the two it is", async () => {
    const { text, html } = await page(outsider(), person("Sam Taylor"));
    expect(html).toContain('aria-busy="true"');
    expect(text).not.toContain("Ask to join");
  });

  it("offers a new workspace to somebody who has none, instead of a list that is empty", async () => {
    for (const gate of [outsider(), { kind: "missing", slug: "nortwind" } as const]) {
      expect((await page(gate, person("Sam Taylor", []), setup())).text).toContain("Make a workspace of your own");
      expect((await page(gate, person("Sam Taylor"), setup())).text).toContain("Go to your workspaces");
    }
  });

  it("says so when no workspace is there", async () => {
    const { text } = await page({ kind: "missing", slug: "nortwind" }, person("Sam Taylor"));
    expect(text).toContain("No workspace here app.acme.example/w/nortwind Check the address for a typo.");
  });
});
