/**
 * In the desktop app, the product API is called with the active account's token, not cookies
 * (contracts/desktop.md, "Signing in": "the web UI asks the bridge which account is active and
 * calls the API with that account's token"). One wrapper around `fetch` does it for every caller:
 * the API client, Better Auth's client and the streams that call `fetch` themselves.
 */
import { onDesktopChange, type OtterfloDesktop } from "./bridge";

/** Whether a request goes to the product API. Relative URLs resolve against the page. */
export function isApiRequest(url: string, apiOrigin: string, base: string): boolean {
  try {
    return new URL(url, base).origin === apiOrigin;
  } catch {
    return false;
  }
}

/**
 * The request's options with the account's `Authorization` header and no cookies. A header the
 * caller set itself (an API key, say) is kept.
 */
export function withBearer(init: RequestInit | undefined, header: string | null, inherited?: Headers): RequestInit {
  const headers = new Headers(inherited);
  new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
  if (header && !headers.has("authorization")) headers.set("authorization", header);
  return { ...init, headers, credentials: "omit" };
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** Puts the wrapper in place. Call once, before the app renders. */
export function installDesktopAuth(bridge: OtterfloDesktop, apiUrl: string, win: Window = window): void {
  const apiOrigin = new URL(apiUrl).origin;
  const original = win.fetch.bind(win);
  // The header for the active account, asked once and again after any account change.
  let header: Promise<string | null> | null = null;
  const current = () => (header ??= bridge.authHeader().catch(() => null));
  onDesktopChange((change) => {
    if (change.what === "accounts") header = null;
  }, win);

  win.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!isApiRequest(urlOf(input), apiOrigin, win.location.href)) return original(input, init);
    const bearer = await current();
    if (input instanceof Request) {
      return original(new Request(input, withBearer(init, bearer, input.headers)));
    }
    return original(input, withBearer(init, bearer));
  };
}
