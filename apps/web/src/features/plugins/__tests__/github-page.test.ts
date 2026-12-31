import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, appAt, GLOBEX, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { githubKeys } from "@/features/github/api";
import type { GithubStatus } from "@/features/github/types";
import { settingsKeys } from "@/features/settings/api";
import { queryKeys } from "@/lib/api/queries";
import { GITHUB_CHANGE_TOOLS, GITHUB_READ_TOOLS } from "../abilities";
import { pluginKeys } from "../api";
import { GithubPluginPage, leavingText } from "../github-page";
import type { Plugin } from "../types";

/* GitHub's page once its app is installed, as an owner of the workspace gets it (Acme), and as a member does (Blue Fern). */

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
}));

beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => vi.unstubAllGlobals());

const GITHUB = {
  id: "p-github",
  kind: "github",
  provider: "github",
  providerName: "GitHub",
  group: "code",
  name: "github.com/acme",
  status: "connected",
  createdBy: { userId: "u-riley", name: "Riley Moore" },
  createdAt: "2026-11-26T12:00:00Z",
} as unknown as Plugin;

const STATUS = {
  configured: true,
  provider: "direct",
  actsAs: "app",
  installation: { id: "77", account: { login: "acme", type: "Organization" }, repositorySelection: "selected", suspended: false, installedBy: null, createdAt: "2026-11-26T12:00:00Z" },
} as GithubStatus;

const tool = (name: string, readOnly: boolean) => ({ tool: name, title: name, source: "otterflo", readOnly, group: { id: "github", title: "GitHub" }, default: readOnly ? "allowed" : "ask", takes: ["allowed", "ask", "off"] });

async function page({ who = "owner", github = GITHUB, status = STATUS }: { who?: "owner" | "member"; github?: Plugin; status?: GithubStatus } = {}): Promise<string> {
  const workspace = who === "owner" ? ACME : GLOBEX;
  const { queryClient, drawn } = await appAt(`/w/${who === "owner" ? "acme" : "blue-fern"}/plugins/github`);
  queryClient.setQueryData(queryKeys.teams(workspace), []);
  queryClient.setQueryData(pluginKeys.list(workspace), [github]);
  queryClient.setQueryData(pluginKeys.activity(workspace, github.id), { pages: [{ plugins: [], items: [], next: null }], pageParams: [null] });
  queryClient.setQueryData(settingsKeys.toolRules(workspace), { workspace: [], personal: [], defaults: "", tools: [...GITHUB_READ_TOOLS.map((name) => tool(name, true)), ...GITHUB_CHANGE_TOOLS.map((name) => tool(name, false))] });
  queryClient.setQueryData(githubKeys.status(workspace), status);
  queryClient.setQueryData(githubKeys.repositories(workspace), []);
  queryClient.setQueryData(githubKeys.mounts(workspace), []);
  return drawn(createElement(GithubPluginPage));
}

describe("GitHub's page", () => {
  it("says who connected it, and has its repos, the rules for its tools and what agents did", async () => {
    const html = await page();
    for (const words of ["github.com/acme", "Connected by Riley Moore", "Manage on GitHub", "Repos", "What agents can do", "No agent has pushed to GitHub yet."]) expect(html).toContain(words);
    expect(html).toMatch(/Reads <span[^>]*>4</);
    expect(html).toMatch(/Changes <span[^>]*>9</);
    expect(html).toContain('aria-label="git_push: Ask first"');
    // The first few of each, and no menu that would set the ones it doesn't show.
    expect(html).not.toContain("watch_pull_request");
    expect(html).not.toContain('aria-label="All changes');
  });

  it("shows a member the rules in words", async () => {
    const html = await page({ who: "member" });
    expect(html).toContain("Ask first");
    expect(html).not.toContain('aria-label="git_push: Ask first"');
  });

  it("offers to install the app again right after it was disconnected, while the list of plugins still has it", async () => {
    const html = await page({ status: { ...STATUS, installation: null } });
    expect(html).toContain("Install on GitHub");
    expect(html).not.toContain("Connected by Riley Moore");
  });

  it("says that disconnecting takes the repos out of Files, and what stays on GitHub", () => {
    expect(leavingText(2)).toContain("Agents stop using its 2 repos, and their folders leave Files.");
    expect(leavingText(1)).toContain("Agents stop using its repo, and the repo’s folder leaves Files.");
    expect(leavingText(2)).toContain("The code and the pull requests stay on GitHub.");
    expect(leavingText(0)).not.toContain("repo");
  });

  it("says that GitHub suspended the app, and where to turn it on again", async () => {
    const html = await page({ github: { ...GITHUB, status: "suspended" } as Plugin });
    expect(html).toContain("Suspended on GitHub, so agents can’t use it.");
    expect(html.match(/Manage on GitHub/g)).toHaveLength(1);
  });
});
