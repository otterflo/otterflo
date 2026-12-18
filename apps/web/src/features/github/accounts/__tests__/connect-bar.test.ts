import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipTrigger } from "@otterflo/ui/components/tooltip";
import type { GithubAccount, GithubAccountConnection } from "../types";

let preview = true;
vi.mock("@/features/github/git-preview", () => ({ gitPreview: () => preview }));
vi.mock("@/lib/api", () => ({ api: { request: vi.fn(() => new Promise(() => undefined)) } }));

const { githubAccountKeys } = await import("../api");
const { ConnectGithubBar, GithubConnectBar } = await import("../connect-bar");
const { CONNECT_BAR_HIDE_MS, CONNECT_BAR_KEY, connectBarVariant, hideConnectBar, readConnectBarHiddenUntil } = await import("../connect-bar-state");

const connection: GithubAccountConnection = {
  login: "alexmorgan",
  name: "Alex Morgan",
  avatarUrl: null,
  githubUserId: "583231",
  connectedAt: "2026-12-17T12:00:00Z",
  status: "active",
  statusReason: null,
};
const account = (patch: Partial<GithubAccount>): GithubAccount => ({ available: true, reason: null, provider: "cloud", connection: null, ...patch });
const NOT_CONNECTED = account({});
const ENDED = account({ connection: { ...connection, status: "needs_reconnect", statusReason: "revoked" } });
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-17T12:00:00Z").getTime();

/** This device's storage, in memory. */
let stored: Map<string, string>;
beforeEach(() => {
  preview = true;
  stored = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function bar(seed: GithubAccount | undefined): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (seed) client.setQueryData(githubAccountKeys.account(), seed);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ConnectGithubBar, { returnTo: "/w/acme/code/pulls/318" })));
}

describe("which pull request bar shows", () => {
  it("asks a person who isn't connected, and one whose sign-in ended; nothing otherwise", () => {
    expect(connectBarVariant(NOT_CONNECTED, 0, NOW)).toBe("connect");
    expect(connectBarVariant(ENDED, 0, NOW)).toBe("reconnect");
    expect(connectBarVariant(account({ connection }), 0, NOW)).toBeNull();
    expect(connectBarVariant(undefined, 0, NOW)).toBeNull();
    expect(connectBarVariant(account({ available: false, reason: "no_oauth_client", provider: null }), 0, NOW)).toBeNull();
  });

  it("stays hidden for 30 days after ×, but a sign-in that ended still shows", () => {
    const until = NOW + 30 * DAY;
    expect(connectBarVariant(NOT_CONNECTED, until, NOW + 29 * DAY)).toBeNull();
    expect(connectBarVariant(NOT_CONNECTED, until, NOW + 30 * DAY)).toBe("connect");
    expect(connectBarVariant(ENDED, until, NOW)).toBe("reconnect");
  });
});

describe("× on the bar", () => {
  it("keeps the day it may show again on this device, 30 days on", () => {
    expect(readConnectBarHiddenUntil()).toBe(0);
    expect(CONNECT_BAR_KEY).toBe("otterflo.github.connect-bar");
    expect(hideConnectBar(NOW)).toBe(NOW + CONNECT_BAR_HIDE_MS);
    expect(CONNECT_BAR_HIDE_MS).toBe(30 * DAY);
    expect(stored.get("otterflo.github.connect-bar")).toBe(String(NOW + 30 * DAY));
    expect(readConnectBarHiddenUntil()).toBe(NOW + 30 * DAY);
  });

  it("reads a damaged value as not hidden", () => {
    stored.set(CONNECT_BAR_KEY, "{oops");
    expect(readConnectBarHiddenUntil()).toBe(0);
  });

  it("calls onHide", () => {
    const onHide = vi.fn();
    const tree = GithubConnectBar({ variant: "connect", connecting: false, onConnect: () => undefined, onHide });
    const trigger = find(tree, TooltipTrigger)[0]!;
    const close = trigger.props.render as ReactElement<{ onClick: () => void; "aria-label": string }>;
    expect(close.props["aria-label"]).toBe("Hide for 30 days");
    close.props.onClick();
    expect(onHide).toHaveBeenCalledTimes(1);
  });
});

describe("the bar", () => {
  it("not connected: Comment and review as yourself, Connect GitHub and ×", () => {
    const html = bar(NOT_CONNECTED);
    expect(html).toContain('data-variant="connect"');
    expect(html).toContain("bg-tint");
    expect(html).toContain(">Comment and review as yourself</p>");
    expect(html).toMatch(/<button[^>]*>Connect GitHub<\/button>/);
    expect(html).toContain('aria-label="Hide for 30 days"');
    expect(html).toContain('data-provider="github"');
  });

  it("needs reconnecting: Your GitHub sign-in ended and Connect again, with no ×", () => {
    const html = bar(ENDED);
    expect(html).toContain('data-variant="reconnect"');
    expect(html).toContain(">Your GitHub sign-in ended</p>");
    expect(html).toMatch(/<button[^>]*>Connect again<\/button>/);
    expect(html).not.toContain("Hide for 30 days");
  });

  it("is nothing when connected, while the account loads, or when sign-in isn't available", () => {
    expect(bar(account({ connection }))).toBe("");
    expect(bar(undefined)).toBe("");
    expect(bar(account({ available: false, reason: "github_not_set_up", provider: null }))).toBe("");
  });

  it("is nothing for 30 days after ×, then back", () => {
    hideConnectBar(NOW);
    expect(bar(NOT_CONNECTED)).toBe("");
    expect(bar(ENDED)).toContain("Your GitHub sign-in ended");
    vi.setSystemTime(NOW + 30 * DAY + 1);
    expect(bar(NOT_CONNECTED)).toContain("Comment and review as yourself");
  });

  it("is nothing at all until git parity ships", () => {
    preview = false;
    expect(bar(NOT_CONNECTED)).toBe("");
    expect(bar(ENDED)).toBe("");
  });

  it("spins Connect while the API answers", () => {
    const html = renderToStaticMarkup(GithubConnectBar({ variant: "connect", connecting: true, onConnect: () => undefined, onHide: () => undefined }));
    expect(html.match(/<button[^>]*>[\s\S]*?Connect GitHub<\/button>/)![0]).toContain('data-slot="spinner"');
  });
});

/** The elements of `type` in a tree of elements, depth first. */
function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((child: ReactNode) => find(child, type));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const own = node.type === type ? [node] : [];
  return [...own, ...find(node.props.children as ReactNode, type)];
}
