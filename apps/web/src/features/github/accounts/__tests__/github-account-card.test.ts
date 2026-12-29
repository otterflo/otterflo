import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AlertDialogAction, AlertDialogCancel, AlertDialogDescription, AlertDialogTitle } from "@otterflo/ui/components/alert-dialog";
import type { GithubAccount, GithubAccountConnection } from "../types";

vi.mock("@/lib/api", () => ({ api: { request: vi.fn() } }));

const { api } = await import("@/lib/api");
const { disconnectMutation, githubAccountKeys } = await import("../api");
const { DisconnectGithubDialog, GithubAccountCard } = await import("../github-account-card");
const request = vi.mocked(api.request);

const connection: GithubAccountConnection = {
  login: "alexmorgan",
  name: "Alex Morgan",
  avatarUrl: null,
  githubUserId: "583231",
  connectedAt: "2026-12-17T12:00:00Z",
  status: "active",
  statusReason: null,
};
const account = (patch: Partial<GithubAccount>): GithubAccount => ({ available: true, reason: null, provider: "direct", connection: null, ...patch });
const NOW = new Date("2026-12-18T12:00:00Z");

function card(value: GithubAccount, { connecting = false }: { connecting?: boolean } = {}): string {
  return renderToStaticMarkup(
    createElement(GithubAccountCard, {
      account: value,
      personName: "Alex Morgan",
      connecting,
      onConnect: () => undefined,
      disconnecting: false,
      onDisconnect: () => Promise.resolve(),
      now: NOW,
    }),
  );
}

/** The text of some markup: every character outside a tag. */
function textOf(markup: string): string {
  let text = "";
  let inTag = false;
  for (const char of markup) {
    if (char === "<") inTag = true;
    else if (char === ">") inTag = false;
    else if (!inTag) text += char;
  }
  return text;
}

/** Each button's text, in order. */
function buttons(html: string): string[] {
  return [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(([, inner]) => textOf(inner!).trim());
}

const DESCRIPTION = "Reviews, comments and merges you make in Otterflo show as you on GitHub.";

describe("the GitHub card", () => {
  it("connected: the green chip, the account with the day it was connected and Disconnect, and the agents' footer", () => {
    const html = card(account({ connection }));
    expect(html).toContain(">GitHub</h2>");
    expect(html).toContain(DESCRIPTION);
    expect(html).toMatch(/data-slot="badge" data-variant="success"[^>]*>[\s\S]*?Connected<\/span>/);
    expect(html).toContain(">alexmorgan<");
    expect(html).toContain("Connected Dec 17");
    // The avatar falls back to the name's initials.
    expect(html).toContain(">AM<");
    // Every agent, so the plain face and not Otterflo's own.
    expect(html).toContain('data-slot="color-icon" data-name="agent"');
    expect(html).toContain("Agents keep working through the workspace&#x27;s GitHub App.");
    expect(buttons(html)).toEqual(["Disconnect"]);
    expect(html).not.toContain("Needs attention");
  });

  it("connected without a name or picture: the login's initial", () => {
    const html = card(account({ connection: { ...connection, name: null } }));
    expect(html).toContain(">A<");
  });

  it("not connected: Connect GitHub, and nothing else", () => {
    const html = card(account({}));
    expect(html).toContain(DESCRIPTION);
    expect(buttons(html)).toEqual(["Connect GitHub"]);
    expect(html).not.toContain('data-slot="badge"');
    expect(html).not.toContain("Agents keep working");
  });

  it("connecting: the button spins and takes no second click", () => {
    const html = card(account({}), { connecting: true });
    const button = html.match(/<button[^>]*>[\s\S]*?Connect GitHub<\/button>/)![0];
    expect(button).toContain('data-slot="spinner"');
    expect(button).toContain('aria-busy="true"');
    expect(button).toMatch(/\sdata-disabled=""|\sdisabled=""/);
  });

  it("needs reconnecting: the amber chip, why, and Connect again", () => {
    const html = card(account({ connection: { ...connection, status: "needs_reconnect", statusReason: "refresh_failed" } }));
    expect(html).toMatch(/data-slot="badge" data-variant="warning"[^>]*>[\s\S]*?Needs attention<\/span>/);
    expect(html).toContain("Your GitHub sign-in ended. Connect again to act as yourself.");
    expect(html).toContain(">alexmorgan<");
    expect(buttons(html)).toEqual(["Connect again"]);
    expect(html).not.toContain("Agents keep working");
  });

  it("not available: the reason, and no button", () => {
    const reasons = {
      github_not_set_up: "GitHub isn&#x27;t set up on this server.",
      no_oauth_client: "Ask your server&#x27;s admin to add the GitHub App&#x27;s client ID and secret.",
      service_off: "Otterflo Cloud&#x27;s GitHub service is off for this server.",
      cloud_unreachable: "Otterflo Cloud can&#x27;t be reached right now.",
    } as const;
    for (const [reason, text] of Object.entries(reasons)) {
      const html = card(account({ available: false, reason: reason as keyof typeof reasons, provider: null }));
      expect(html, reason).toContain(text);
      expect(buttons(html), reason).toEqual([]);
      expect(html, reason).not.toContain('data-slot="badge"');
    }
  });
});

/** The elements of `type` in a tree of elements, depth first. */
function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((child: ReactNode) => find(child, type));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const own = node.type === type ? [node] : [];
  return [...own, ...find(node.props.children as ReactNode, type)];
}

/** The text in a tree of elements. */
function text(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map((child: ReactNode) => text(child)).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : "";
}

function dialog(overrides: { onCancel?: () => void; onConfirm?: () => void; pending?: boolean } = {}) {
  const onCancel = vi.fn(overrides.onCancel);
  const onConfirm = vi.fn(overrides.onConfirm);
  const tree = DisconnectGithubDialog({ open: true, pending: overrides.pending ?? false, personName: "Alex Morgan", onCancel, onConfirm });
  return { tree, onCancel, onConfirm };
}

describe("Disconnect's question", () => {
  beforeEach(() => request.mockReset());

  it("asks with the spec's words: what stops, and how comments go after", () => {
    const { tree } = dialog();
    expect(text(find(tree, AlertDialogTitle)[0])).toBe("Disconnect GitHub?");
    expect(text(find(tree, AlertDialogDescription)[0])).toBe(
      'Your reviews and merges in Otterflo stop showing as you. Comments go through the workspace\'s GitHub App as "Alex Morgan via Otterflo", and approving needs you to connect again.',
    );
    const [action] = find(tree, AlertDialogAction);
    expect(action!.props.variant).toBe("destructive");
    expect(text(action)).toBe("Disconnect");
    expect(text(find(tree, AlertDialogCancel)[0])).toBe("Cancel");
  });

  it("Cancel closes it and changes nothing", async () => {
    const queryClient = new QueryClient();
    const observer = new MutationObserver(queryClient, disconnectMutation(queryClient));
    const { tree, onCancel, onConfirm } = dialog({ onConfirm: () => void observer.mutate() });
    // Cancel is the dialog's own close: it has no handler of its own, and closing reaches onCancel only.
    expect(find(tree, AlertDialogCancel)[0]!.props.onClick).toBeUndefined();
    (tree.props as { onOpenChange: (open: boolean) => void }).onOpenChange(false);
    await Promise.resolve();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("Disconnect calls DELETE /v1/me/github and the card shows no connection", async () => {
    request.mockResolvedValue(undefined);
    const queryClient = new QueryClient();
    queryClient.setQueryData<GithubAccount>(githubAccountKeys.account(), account({ connection }));
    const observer = new MutationObserver(queryClient, disconnectMutation(queryClient));
    const { tree, onCancel } = dialog({ onConfirm: () => void observer.mutate() });
    (find(tree, AlertDialogAction)[0]!.props.onClick as () => void)();
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
    expect(request).toHaveBeenCalledExactlyOnceWith("DELETE", "/v1/me/github");
    expect(queryClient.getQueryData<GithubAccount>(githubAccountKeys.account())?.connection).toBeNull();
    expect(queryClient.getQueryState(githubAccountKeys.account())?.isInvalidated).toBe(true);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("spins Disconnect while the API answers", () => {
    const { tree } = dialog({ pending: true });
    expect(find(tree, AlertDialogAction)[0]!.props.loading).toBe(true);
  });
});
