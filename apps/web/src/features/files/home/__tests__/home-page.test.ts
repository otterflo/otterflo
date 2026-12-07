import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { Team } from "@/lib/api/types";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import type { FilesHome } from "../api";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#file", className }, children),
}));

const { FilesHomeView } = await import("../home-page");
const { workingWord } = await import("@/features/chats/working-words");

const NOW = new Date(2026, 11, 6, 15, 0);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const CASEY = { userId: "u-casey", name: "Casey Foster" };
const OTTERFLO = { id: "otterflo", name: "Otterflo" };

const GENERAL: Team = { id: "t-general", name: "General", key: "GEN", color: "saffron", icon: "home", rootId: "r-general", isGeneral: true, memberCount: 3, isMember: true };
const by = { ...CASEY, agent: OTTERFLO, runId: "run-casey" };
const NODES: TreeNode[] = [
  { id: "r-general", parentId: null, rootId: "r-general", kind: "folder", name: "General", path: "", updatedAt: ago(900), updatedBy: { ...ALEX, agent: null, runId: null } },
  { id: "n-hero", parentId: "r-general", rootId: "r-general", kind: "file", name: "hero-copy.md", path: "", version: 3, size: 900, mediaType: "text/markdown", updatedAt: ago(1), updatedBy: by },
];

const HOME: FilesHome = {
  since: ago(24 * 60),
  suggestions: [],
  changes: [
    { seq: 9, nodeId: "n-hero", rootId: "r-general", fromRootId: null, parentId: "r-general", kind: "update", nodeKind: "file", name: "hero-copy.md", path: "", version: 3, size: 900, mediaType: "text/markdown", by: { ...by, device: null }, at: ago(1) },
  ],
  runs: [{ id: "run-casey", status: "running", state: "working", agent: OTTERFLO, person: CASEY, chatId: null, taskId: null, finishedAt: null }],
  comments: [],
  more: false,
};

function render(home: FilesHome): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(FilesHomeView, {
        workspaceName: "Acme",
        me: ALEX.userId,
        state: loadTree(emptyTree, { full: true, cursor: "9", removed: [], nodes: NODES }),
        storage: null,
        workspaceId: "ws-acme",
        byRoot: new Map([[GENERAL.rootId, GENERAL]]),
        home,
        loading: false,
        error: false,
        onRetry: () => undefined,
        now: NOW,
        who: "everyone",
        onWho: () => undefined,
        onNewChat: () => undefined,
        onSeen: () => undefined,
        onOpen: () => undefined,
        onReview: () => undefined,
      }),
    ),
  );
}

describe("Files Home's rows", () => {
  it("says a running agent's otter word where it would say Working, and Working to screen readers", () => {
    const html = render(HOME);
    const word = workingWord("run-casey");
    expect(html).toContain("is changing");
    expect(html).toContain(`<span aria-hidden="true">${word}</span><span class="sr-only">Working</span>`);
    expect(html).toContain('aria-label="An agent is working"');
    expect(html).not.toMatch(/text-tint-foreground">Working</);
  });
});
