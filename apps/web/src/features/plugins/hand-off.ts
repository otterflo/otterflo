/*
 * The hand-off to a provider and the return (W121b; contracts/plugins.md, "Through the connect service"):
 * a tab opened on the click, pointed at the flow's address once the API answers; the tab that
 * comes back tells this one on a BroadcastChannel and closes itself.
 */

/** The channel the sign-in's last tab tells the first one on. */
export const PLUGINS_CHANNEL = "otterflo-plugins";

export interface ReturnMessage {
  type: "connect-return";
  flow: string;
  status: string;
}

export function isReturnMessage(value: unknown): value is ReturnMessage {
  return Boolean(value) && typeof value === "object" && (value as ReturnMessage).type === "connect-return" && typeof (value as ReturnMessage).flow === "string";
}

/**
 * A blank tab, opened while the click still counts (browsers block a tab opened after a request
 * returns). Null when the browser blocked it anyway: the dialog then offers "Open … again".
 */
export function openBlankTab(open: (url: string, target: string) => Window | null = (url, target) => window.open(url, target)): Window | null {
  const tab = open("", "_blank");
  if (!tab) return null;
  try {
    // The provider's page never gets a handle on Otterflo's tab.
    tab.opener = null;
  } catch {
    // Some browsers don't let it be set; the tab is still ours to point somewhere.
  }
  return tab;
}

/** Points the blank tab at the provider, or opens a new one when there is none. */
export function sendTabTo(tab: Window | null, url: string, open: (url: string, target: string, features?: string) => Window | null = (u, t, f) => window.open(u, t, f)): boolean {
  if (tab && !tab.closed) {
    tab.location.href = url;
    return true;
  }
  return open(url, "_blank", "noopener") !== null;
}

/** Listens for the return; the returned function stops listening. Without BroadcastChannel, nothing. */
export function onReturn(listener: (message: ReturnMessage) => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  const channel = new BroadcastChannel(PLUGINS_CHANNEL);
  channel.onmessage = (event: MessageEvent) => {
    if (isReturnMessage(event.data)) listener(event.data);
  };
  return () => channel.close();
}

/** The last tab's side: tells the first tab. False when the browser can't. */
export function announceReturn(flow: string, status: string): boolean {
  if (typeof BroadcastChannel === "undefined") return false;
  const channel = new BroadcastChannel(PLUGINS_CHANNEL);
  channel.postMessage({ type: "connect-return", flow, status } satisfies ReturnMessage);
  channel.close();
  return true;
}

/** "Waiting for LinkedIn" turns to "Open again" advice after this long (W121b's foot). */
export const STALE_AFTER_MS = 10 * 60_000;
