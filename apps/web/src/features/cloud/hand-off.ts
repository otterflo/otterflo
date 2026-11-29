/*
 * Linking's hand-off and return (W127; contracts/cloud-services.md, "Sign-in and return"): a tab
 * opened on the click, pointed at app.otterflo.com once the API answers; the tab that comes back
 * (`/link-done`) tells this one on the `otterflo-cloud` BroadcastChannel and closes itself. An
 * approval on app.otterflo.com (a service turned on that the key lacks) comes back the same way.
 */

export const CLOUD_CHANNEL = "otterflo-cloud";

export interface LinkReturnMessage {
  type: "link-return";
  /** `linked`, `approved`, `not_approved` or `error`. */
  status: string;
  reason: string | null;
}

export function isLinkReturn(value: unknown): value is LinkReturnMessage {
  return Boolean(value) && typeof value === "object" && (value as LinkReturnMessage).type === "link-return" && typeof (value as LinkReturnMessage).status === "string";
}

/** Listens for the return; the returned function stops listening. Without BroadcastChannel, nothing. */
export function onLinkReturn(listener: (message: LinkReturnMessage) => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  const channel = new BroadcastChannel(CLOUD_CHANNEL);
  channel.onmessage = (event: MessageEvent) => {
    if (isLinkReturn(event.data)) listener(event.data);
  };
  return () => channel.close();
}

/** `/link-done`'s side: tells the first tab. False when the browser can't. */
export function announceLinkReturn(status: string, reason: string | null): boolean {
  if (typeof BroadcastChannel === "undefined") return false;
  const channel = new BroadcastChannel(CLOUD_CHANNEL);
  channel.postMessage({ type: "link-return", status, reason } satisfies LinkReturnMessage);
  channel.close();
  return true;
}

/** What `/link-done?status=&reason=` says when the browser keeps the tab open. Only words: nothing is trusted. */
export function linkDonePage(search: string): { kind: "linked" | "approved" | "failed"; title: string; line: string } {
  const query = new URLSearchParams(search);
  const status = query.get("status") ?? "";
  const reason = query.get("reason") ?? "";
  if (status === "linked") return { kind: "linked", title: "This server is linked", line: "Otterflo has it. You can close this tab." };
  if (status === "approved") return { kind: "approved", title: "Approved", line: "Otterflo has it. You can close this tab." };
  if (status === "not_approved") return { kind: "failed", title: "Not approved", line: "The account didn’t approve it, so nothing changed. Ask again from Otterflo." };
  if (reason === "wrong_person") return { kind: "failed", title: "Not linked yet", line: "Sign in to Otterflo as the server admin who started it, then finish it there." };
  if (reason === "expired") return { kind: "failed", title: "Not linked", line: "It waited 30 minutes, so nothing was kept. Link again in Otterflo." };
  return { kind: "failed", title: "Not linked", line: "Nothing was kept. Try again in Otterflo." };
}
