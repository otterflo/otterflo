import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { GithubRepository, GithubStatus, RepoMount } from "../types";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({ workspace: { id: "ws_1", name: "Acme", role: "owner" }, me: "u1" }),
}));

const { GithubCard, installationUrl, repoRows } = await import("../plugins-github");
const { githubKeys } = await import("../api");

const installation = {
  id: "77",
  account: { login: "acme", type: "Organization" },
  repositorySelection: "selected",
  suspended: false,
  installedBy: { userId: "u1", name: "Alex Morgan" },
  createdAt: "2026-11-26T12:00:00Z",
};
const connected: GithubStatus = { configured: true, provider: "direct", actsAs: "app", installation };
const repositories: GithubRepository[] = [
  { repo: "acme/web", private: true, defaultBranch: "main", mounted: true, language: "TypeScript" },
  { repo: "acme/mobile", private: true, defaultBranch: "main", mounted: false, language: "Swift" },
];
const mounts: RepoMount[] = [{ id: "m1", teamId: "t-dev", path: "/Development/web", name: "web", repo: "acme/web", defaultBranch: "main", openPullRequests: 2 }];

function render(status: GithubStatus | null, options: { manage?: boolean; seed?: (client: QueryClient) => void } = {}): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  options.seed?.(client);
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(GithubCard, { status, manage: options.manage ?? true, workspaceName: "Acme", workspaceId: "ws_1" })),
  );
}

describe("GitHub on Plugins, not connected", () => {
  it("offers Install on GitHub to an owner, with what the app can and never does", () => {
    const html = render({ configured: true, provider: "direct", actsAs: "app", installation: null });
    expect(html).toContain("Not connected");
    expect(html).toContain("Put Acme’s repos in Files. Agents work on them in branches and pull requests.");
    expect(html).toMatch(/<button[^>]*>(?:<[^>]+>)*Install on GitHub/);
    for (const step of ["Install the app", "Pick repos to share", "Put each one in a folder"]) expect(html).toContain(step);
    expect(html).toContain("Push to its own otterflo/… branches");
    // The push rule: pushes to its own branch go without asking; rewriting one asks.
    expect(html).toContain("Rewrites a branch without asking");
    expect(html).toContain("Merges without your OK, or pushes to main");
    expect(html).not.toContain("Pushes without a person saying yes");
  });

  it("tells a member an owner or admin installs it, with no button", () => {
    const html = render({ configured: true, provider: "direct", actsAs: "app", installation: null }, { manage: false });
    expect(html).toContain("An owner or admin can install it");
    expect(html).not.toContain("Install on GitHub");
  });

  it("says when GitHub isn't set up on this server", () => {
    const html = render(null);
    expect(html).toContain("GitHub isn’t set up on this server");
    expect(html).not.toContain("Install on GitHub");
  });
});

describe("GitHub on Plugins, connected", () => {
  it("shows no repos before they are read", () => {
    const html = render(connected);
    expect(html).toContain("Loading the repos");
    expect(html).not.toContain("acme/web");
  });

  it("lists each repo, where it is in Files, and Add to Files for one that isn't", () => {
    const html = render(connected, {
      seed: (client) => {
        client.setQueryData(githubKeys.repositories("ws_1"), repositories);
        client.setQueryData(githubKeys.mounts("ws_1"), mounts);
      },
    });
    expect(html).toContain("acme/web");
    expect(html).toContain("TypeScript");
    expect(html).toContain("2 open pull requests");
    expect(html).toContain("Development");
    expect(html).not.toContain("Development / web");
    expect(html).toContain("acme/mobile");
    // A repo has the same icon here as in Files, in Files or not.
    expect(html.match(/data-name="repo"/g)).toHaveLength(2);
    expect(html).toMatch(/aria-label="Add acme\/mobile to Files"/);
    expect(html).toContain("2 shared with Otterflo, 1 in Files");
    expect(html).toContain("Share more from GitHub");
  });

  it("says where a repo is when its folder has another name", () => {
    const html = render(connected, {
      seed: (client) => {
        client.setQueryData(githubKeys.repositories("ws_1"), repositories);
        client.setQueryData(githubKeys.mounts("ws_1"), [{ ...mounts[0]!, path: "/Development/site", name: "site" }]);
      },
    });
    expect(html).toContain("Development / site");
  });

  it("says when the app sees no repos", () => {
    const html = render(connected, {
      seed: (client) => {
        client.setQueryData(githubKeys.repositories("ws_1"), []);
        client.setQueryData(githubKeys.mounts("ws_1"), []);
      },
    });
    expect(html).toContain("The app can’t see any repos yet. Share some from GitHub.");
  });

  it("shows a member the repos in Files only, with no Add to Files", () => {
    const html = render(connected, { manage: false, seed: (client) => client.setQueryData(githubKeys.mounts("ws_1"), mounts) });
    expect(html).toContain("acme/web");
    expect(html).not.toContain("acme/mobile");
    expect(html).not.toContain("Add to Files");
  });
});

describe("repo rows and links", () => {
  it("joins GitHub's list with the mounts, by repo", () => {
    const rows = repoRows(repositories, mounts);
    expect(rows.map((row) => [row.repo, row.mount?.path ?? null])).toEqual([
      ["acme/web", "/Development/web"],
      ["acme/mobile", null],
    ]);
    expect(repoRows(undefined, mounts).map((row) => row.repo)).toEqual(["acme/web"]);
  });

  it("keeps the repos in Files the app no longer sees, after GitHub's list", () => {
    const removed = { ...mounts[0]!, id: "m_api", repo: "acme/api", path: "/Development/api", name: "api", status: "disconnected" as const, statusReason: "removed_from_app" as const };
    const rows = repoRows(repositories, [...mounts, removed]);
    expect(rows.map((row) => [row.repo, row.github ? "github" : null, row.mount?.path ?? null])).toEqual([
      ["acme/web", "github", "/Development/web"],
      ["acme/mobile", "github", null],
      ["acme/api", null, "/Development/api"],
    ]);
  });

  it("says a repo in Files isn't shared with the app any more, and counts only the shared ones", () => {
    const removed = { ...mounts[0]!, id: "m_api", repo: "acme/api", path: "/Development/api", name: "api", status: "disconnected" as const, statusReason: "removed_from_app" as const };
    const html = render(connected, {
      seed: (client) => {
        client.setQueryData(githubKeys.repositories("ws_1"), repositories);
        client.setQueryData(githubKeys.mounts("ws_1"), [...mounts, removed]);
      },
    });
    expect(html).toContain("acme/api");
    expect(html).toContain("Not shared with the app on GitHub");
    expect(html).toContain("2 shared with Otterflo, 2 in Files");
  });

  it("points Manage at the installation's page", () => {
    expect(installationUrl(installation)).toBe("https://github.com/organizations/acme/settings/installations/77");
    expect(installationUrl({ ...installation, account: { login: "alex", type: "User" } })).toBe("https://github.com/settings/installations/77");
  });
});
