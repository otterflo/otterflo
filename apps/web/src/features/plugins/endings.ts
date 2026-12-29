/*
 * How a connect ends, in words: the sign-in tab that stays open, and the connect
 * dialog's card when it doesn't connect. Plain functions; contracts/plugins.md has the codes.
 */
import { firstName } from "@/features/chats/format";
import { SLUG_PATTERN } from "@/features/onboarding/workspace-form";
import type { ConnectFlow } from "./types";

// The tab a provider's sign-in comes back to ----------------------------------------------

export interface ReturnPage {
  /** `connected`, a flow that ended without an account (stopped by the person, or for another reason), or one this page can't tell (still pending). */
  kind: "connected" | "canceled" | "failed" | "unknown";
  /** The provider's id, for its tile; null when the address doesn't name one. */
  provider: string | null;
  title: string;
  line: string;
  /** Back to Otterflo: the workspace's Plugins, or Otterflo's home. */
  back: string;
}

/**
 * What `/plugins/connected?flow=&status=&provider=&name=&workspace=` shows when the browser keeps
 * the tab open. The address is only words to show: nothing here is trusted or sent anywhere.
 */
export function returnPage(search: string): ReturnPage {
  const query = new URLSearchParams(search);
  const status = query.get("status") ?? "";
  const id = query.get("provider") ?? "";
  const provider = /^[a-z0-9-]{1,40}$/.test(id) ? id : null;
  const given = (query.get("name") ?? "").trim();
  const name = given && given.length <= 60 && !/[\u0000-\u001f<>]/.test(given) ? given : provider ? capitalize(provider) : "The account";
  const slug = query.get("workspace") ?? "";
  const back = SLUG_PATTERN.test(slug) ? `/w/${slug}/plugins` : "/";
  if (status === "connected") return { kind: "connected", provider, title: `${name} is connected`, line: "Otterflo has it. You can close this tab.", back };
  if (status === "canceled") return { kind: "canceled", provider, title: `You canceled at ${name === "The account" ? "the sign-in" : name}`, line: "Nothing was saved.", back };
  if (status === "failed" || status === "expired") {
    return { kind: "failed", provider, title: `${name} didn’t connect`, line: "Nothing was saved. Try again in Otterflo.", back };
  }
  return { kind: "unknown", provider, title: "", line: "You can close this tab. Otterflo has it from here.", back };
}

function capitalize(id: string): string {
  return id
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

// The connect dialog's endings ---------------------------------------------------------------

/**
 * The mark on the ring: canceled (gray ×), timed out (gray clock), already here (green ✓),
 * another account (red person), the organization's admin to approve first (gray shield),
 * anything else (red ×).
 */
export type EndingBadge = "canceled" | "expired" | "already" | "different" | "admin" | "failed";

export interface Ending {
  badge: EndingBadge;
  title: string;
  line: string;
  /** Try again: a connect goes back to its first step, a reconnect to the provider. */
  tryAgain: boolean;
  /** "See the account": the account here that already holds it, when the person may open it. */
  seeAccount: { id: string; handle: string } | null;
  /** The link to send the organization's admin (`admin_consent_required`), when the connect service gave one. */
  adminLink?: string | null;
}

/**
 * The ended card for a flow that didn't connect: a title and a badge per
 * ending, and the next step. Nothing was saved in any of them.
 */
export function connectEnding(flow: Pick<ConnectFlow, "status" | "error">, providerName: string, context: { viewerId: string; workspaceName: string }): Ending {
  const error = flow.error;
  const code = error?.code ?? null;
  if (flow.status === "expired" || code === "state_expired") {
    return { badge: "expired", title: "The sign-in timed out", line: "It waited 30 minutes. Nothing was saved.", tryAgain: true, seeAccount: null };
  }
  if (code === "access_denied") {
    return { badge: "canceled", title: `You canceled at ${providerName}`, line: "Nothing was saved.", tryAgain: true, seeAccount: null };
  }
  if (code === "bound_in_workspace") {
    const account = error?.account ?? null;
    const handle = account?.handle ?? error?.signedInAs ?? null;
    let line: string;
    if (!handle) line = "This account is already connected in this workspace.";
    else if (!account) line = `${handle} is already connected in this workspace.`;
    else if (account.owner.kind === "workspace") line = `${handle} is ${context.workspaceName}’s account in this workspace.`;
    else if (account.owner.userId === context.viewerId) line = `${handle} is your own account in this workspace.`;
    else line = `${handle} is ${firstName(account.owner.name)}’s own account in this workspace.`;
    return { badge: "already", title: "Already connected here", line, tryAgain: false, seeAccount: account ? { id: account.id, handle: account.handle } : null };
  }
  if (code === "wrong_account") {
    const line =
      error?.signedInAs && error.expected
        ? `You signed in as ${error.signedInAs}. Sign in as ${error.expected} to connect it again.`
        : (error?.message ?? "You signed in as another account than the one that was connected.");
    return { badge: "different", title: "That’s a different account", line, tryAgain: true, seeAccount: null };
  }
  if (code === "admin_consent_required") {
    const link = adminLinkOf(error?.adminConsentUrl);
    return {
      badge: "admin",
      title: "Your admin must approve Otterflo",
      line: link
        ? `${providerName} lets only your organization’s admin allow Otterflo. Send them this link, then try again.`
        : `Ask your organization’s admin to approve Otterflo in ${providerName}, then try again.`,
      tryAgain: true,
      seeAccount: null,
      adminLink: link,
    };
  }
  return { badge: "failed", title: `${providerName} didn’t connect`, line: error?.message ?? "Nothing was saved.", tryAgain: true, seeAccount: null };
}

/** The admin's link as the API gave it, when it is an https address; anything else isn't shown. */
export function adminLinkOf(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).protocol === "https:" ? raw : null;
  } catch {
    return null;
  }
}

/** The admin's link, short enough for its row: host and path, no query. */
export function adminLinkLabel(link: string): string {
  try {
    const url = new URL(link);
    return `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return link;
  }
}
