// The desktop app's sign-in link (contracts/desktop.md, "Signing in"): what the app puts in
// `/desktop/sign-in?challenge=&state=&device=`, and the one place the page sends the browser back
// to, `otterflo://signed-in`. Framework-free.
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";

/** What the app asked for: its PKCE challenge, its `state`, and the Mac's name. */
export interface DesktopSignInRequest {
  challenge: string;
  state: string;
  device: string;
}

/** An S256 challenge: base64url of a SHA-256 hash, without padding. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
/** The app's `state`: unreserved URL characters only, so it goes back unchanged. */
const STATE = /^[A-Za-z0-9._~-]{1,128}$/;
/**
 * Control characters, and the ones that reorder or hide text (bidirectional marks, overrides and
 * isolates, line and paragraph separators), never make a device name: the API's rule exactly
 * (apps/api/src/desktop/lib/desktop-sign-in.ts). A joiner inside an emoji is fine.
 */
function unsafeInName(codePoint: number): boolean {
  return (
    codePoint < 0x20 ||
    (codePoint >= 0x7f && codePoint <= 0x9f) ||
    codePoint === 0x200e ||
    codePoint === 0x200f ||
    codePoint === 0x2028 ||
    codePoint === 0x2029 ||
    (codePoint >= 0x202a && codePoint <= 0x202e) ||
    (codePoint >= 0x2066 && codePoint <= 0x2069)
  );
}
export const MAX_DEVICE_LENGTH = 64;

/** Where the page sends the browser, always this address and never one from the link. */
export const DESKTOP_RETURN_URL = "otterflo://signed-in";

/** A device name as the app sent it, trimmed: 1 to 64 characters, with no control characters. */
export function deviceName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const device = value.trim();
  const characters = [...device];
  if (characters.length === 0 || characters.length > MAX_DEVICE_LENGTH) return null;
  if (characters.some((character) => unsafeInName(character.codePointAt(0) ?? 0))) return null;
  return device;
}

/**
 * The request in a link's query string (`?challenge=&state=&device=`), or null when anything is
 * missing, repeated or malformed: the page then shows the expired state and never calls the API.
 */
export function readDesktopSignIn(search: string): DesktopSignInRequest | null {
  const params = new URLSearchParams(search);
  const one = (name: string) => {
    const values = params.getAll(name);
    return values.length === 1 ? values[0]! : null;
  };
  const challenge = one("challenge");
  const state = one("state");
  const device = deviceName(one("device"));
  if (!challenge || !CHALLENGE.test(challenge) || !state || !STATE.test(state) || !device) return null;
  return { challenge, state, device };
}

/** This page's own address for the request, to come back to after signing in (Google, codes). */
export function desktopSignInPath(request: DesktopSignInRequest): string {
  const params = new URLSearchParams({ challenge: request.challenge, state: request.state, device: request.device });
  return `/desktop/sign-in?${params.toString()}`;
}

/** Back to the app with the code: `otterflo://signed-in?code=&state=`. */
export function signedInLink(code: string, state: string): string {
  return `${DESKTOP_RETURN_URL}?${new URLSearchParams({ code, state }).toString()}`;
}

/** Back to the app after Cancel: `otterflo://signed-in?error=access_denied&state=`. */
export function canceledLink(state: string): string {
  return `${DESKTOP_RETURN_URL}?${new URLSearchParams({ error: "access_denied", state }).toString()}`;
}

/** Inside another page's frame, Continue could be clicked without the person knowing (clickjacking). */
export function isFramed(win: { readonly top: unknown; readonly self: unknown } = window): boolean {
  try {
    return win.top !== win.self;
  } catch {
    // A cross-origin parent can't even be compared.
    return true;
  }
}

/** A code lives 2 minutes (contracts/desktop.md). */
export const CODE_LIFETIME_MS = 2 * 60_000;

/**
 * How long until the code the API returned expires, by this browser's clock. A clock far off the
 * server's would make that nonsense (already over, or hours away), so then it is the 2 minutes.
 */
export function codeLifetimeMs(expiresAt: string, now: number = Date.now()): number {
  const left = Date.parse(expiresAt) - now;
  return Number.isFinite(left) && left > 0 && left <= CODE_LIFETIME_MS + 30_000 ? left : CODE_LIFETIME_MS;
}

/**
 * What a failed Continue means for the page: the link was already used or is malformed
 * (`expired`), the browser's session ended (`signed-out`), or something to say on the card.
 */
export function grantFailure(error: unknown): { kind: "expired" } | { kind: "signed-out" } | { kind: "error"; message: string } {
  if (isApiError(error, "conflict") || isApiError(error, "invalid")) return { kind: "expired" };
  if (isApiError(error, "unauthorized")) return { kind: "signed-out" };
  if (isApiError(error, "rate_limited")) return { kind: "error", message: "Too many tries. Wait a moment, then press Continue again." };
  return { kind: "error", message: failureText(error, "Something went wrong. Try again.") };
}
