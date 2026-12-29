import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, appAt, GLOBEX, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { sourceKeys } from "@/features/sources/api";
import { AddRunnerPage, connectedLine } from "../add-runner-page";
import { runnerKeys } from "../api";
import { RunnerPage, runTag } from "../runner-page";
import { RunnersPage } from "../runners-page";
import type { Runner } from "../types";

/*
 * Runners' pages at both of their addresses, for an owner (Acme) and for a member (Blue Fern).
 */

const ID = "d945f448-6f53-43f4-af5b-f8a05d0c4840";
let place: "plugins" | "settings" = "plugins";
vi.mock("../routes", async (original) => ({ ...(await original<typeof import("../routes")>()), useRunnersPlace: () => place }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ runner: `studio-mac-mini-${ID.replaceAll("-", "")}` }),
  Link: ({ to, className, children }: { to?: string; className?: string; children: ReactNode }) => createElement("a", { href: to ?? "#", className }, children),
}));

beforeEach(() => void vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => {
  vi.unstubAllGlobals();
  place = "plugins";
});

const runner = (over: Partial<Runner> = {}): Runner => ({
  id: ID,
  workspaceId: ACME,
  name: "Studio Mac mini",
  tokenStart: "ofrn_a1b2c3d",
  status: "online",
  lastSeenAt: new Date().toISOString(),
  version: "0.33.0",
  serves: { agents: ["claude-code"], models: ["anthropic"], sandbox: true, sources: [] },
  activeRuns: 0,
  createdBy: { userId: "u-alex", name: "Alex Morgan" },
  createdAt: "2026-12-01T10:00:00Z",
  ...over,
});

async function drawn(what: () => ReactNode, { of = ACME, runners = [runner()] }: { of?: string; runners?: Runner[] } = {}) {
  const app = await appAt(`/w/${of === ACME ? "acme" : "blue-fern"}/plugins/runners`);
  app.queryClient.setQueryData(runnerKeys.all(of), runners);
  app.queryClient.setQueryData(runnerKeys.runs(of), []);
  app.queryClient.setQueryData(sourceKeys.all(of), []);
  return app.drawn(createElement(what));
}

describe("the list", () => {
  it("says what each serves, what runs on it and how it stands", async () => {
    const markup = await drawn(RunnersPage, { runners: [runner({ activeRuns: 2, members: true }), runner({ id: "two", name: "Office server", status: "offline", activeRuns: 1 })] });
    expect(markup).toContain("Anthropic");
    for (const words of ["2 running", "Open to members", "Online", "1 waiting", "Offline", "2 of 50 runners"]) expect(markup).toContain(words);
  });

  it("says what is wrong with one", async () => {
    expect(await drawn(RunnersPage, { runners: [runner({ needsUpdate: true })] })).toContain("Needs an update");
  });

  it("is an owner's or an admin's", async () => {
    const markup = await drawn(RunnersPage, { of: GLOBEX });
    expect(markup).toContain("Only owners and admins see runners.");
    expect(markup).not.toContain("Studio Mac mini");
  });
});

describe("a runner", () => {
  it.each(["plugins", "settings"] as const)("has its name, its token's start and the way back in %s", async (at) => {
    place = at;
    const markup = await drawn(RunnerPage);
    expect(markup).toContain("Studio Mac mini");
    expect(markup).toContain("ofrn_a1b2c3d…");
    expect(markup).toContain(`href="/w/$workspace/${at}/runners"`);
    expect(markup).toContain('aria-label="More"');
    expect(markup.includes('data-slot="page-body"')).toBe(at === "plugins");
  });

  it("shows how to start one that never connected", async () => {
    const markup = await drawn(RunnerPage, { runners: [runner({ status: "offline", lastSeenAt: null, version: null })] });
    expect(markup).toContain("Set it up");
    expect(markup).not.toContain("What it serves");
  });

  it("is an owner's or an admin's", async () => {
    expect(await drawn(RunnerPage, { of: GLOBEX })).not.toContain("Studio Mac mini");
  });
});

describe("adding one", () => {
  it("starts with a name, and a member only reads why they can't", async () => {
    expect(await drawn(AddRunnerPage)).toContain("Create runner");
    const markup = await drawn(AddRunnerPage, { of: GLOBEX });
    expect(markup).toContain("Only owners and admins add runners.");
    expect(markup).not.toContain("Create runner");
  });

  it("says what it can run once it connects", () => {
    expect(connectedLine({ serves: { agents: ["codex"], models: ["openai", "openai-compatible"], sandbox: true, sources: [{ id: "a", name: "Billing" }] } }, ["Codex"])).toBe("Runs Codex · OpenAI key, Local models · 1 database");
    expect(connectedLine({ serves: { agents: [], models: [], sandbox: false, sources: [] } }, [])).toBe("No agent images yet");
  });
});

describe("a run's tag", () => {
  const alex = { userId: "u-alex", name: "Alex Morgan" };
  it("is amber only when it waits for who looks", () => {
    expect(runTag({ status: "waiting_approval", startedBy: alex }, "u-alex")).toEqual({ tone: "amber", text: "Waiting for you" });
    expect(runTag({ status: "waiting_approval", startedBy: alex }, "u-dana")).toEqual({ tone: "gray", text: "Waiting for Alex" });
    expect(runTag({ status: "finished", startedBy: alex }, "u-alex")).toBeNull();
  });
});
