/*
 * The consent page's address and Better Auth's answers (contracts/agents-anywhere.md,
 * "Authorizing"). Better Auth sends the browser to `/authorize?<signed query>`, as its login page
 * and as its consent page; the page reads that query as it is, and hands it back unchanged.
 */
import { isApiError } from "@/lib/http/errors";

/** The signed query in `/authorize`'s address, as it is, or null when it isn't one. */
export function readSignedQuery(search: string): string | null {
  const raw = search.startsWith("?") ? search.slice(1) : search;
  if (!raw || raw.length > 8192) return null;
  const params = new URLSearchParams(raw);
  return params.get("client_id") && params.get("sig") ? raw : null;
}

/** Better Auth signs the query for 10 minutes (`exp`, in seconds); after that, Allow can't work. */
export function signedQueryExpired(query: string, now: number = Date.now()): boolean {
  const exp = Number(new URLSearchParams(query).get("exp"));
  return Number.isFinite(exp) && exp > 0 && exp * 1000 < now;
}

/** Where Better Auth sends the browser next: this page again (the consent step), or the agent. */
export type OAuthNext = { kind: "consent" } | { kind: "leave"; url: string };

/**
 * What a `/oauth2/continue` or `/oauth2/consent` answer means. Null when it names neither, or an
 * address no browser should be sent to.
 */
export function oauthNext(answer: unknown, webOrigin: string): OAuthNext | null {
  const body = (answer ?? {}) as { url?: unknown; redirect_uri?: unknown };
  const target = typeof body.url === "string" ? body.url : typeof body.redirect_uri === "string" ? body.redirect_uri : null;
  if (!target) return null;
  let url: URL;
  try {
    url = new URL(target, webOrigin);
  } catch {
    return null;
  }
  if (url.origin === new URL(webOrigin).origin && url.pathname === "/authorize") return { kind: "consent" };
  if (["javascript:", "vbscript:", "data:", "blob:", "file:"].includes(url.protocol)) return null;
  return { kind: "leave", url: url.toString() };
}

/** Why Allow didn't go through: the link ran out, or a sentence to show. */
export type ConsentFailure = { kind: "expired" } | { kind: "signed-out" } | { kind: "message"; message: string };

export function consentFailure(error: unknown): ConsentFailure {
  if (isApiError(error, "unauthorized") && !isOAuthError(error.body, "invalid_signature")) return { kind: "signed-out" };
  if (isApiError(error)) {
    const body = (error.body ?? {}) as { error?: unknown; error_description?: unknown; message?: unknown };
    if (body.error === "invalid_signature") return { kind: "expired" };
    const text = [body.error_description, body.message, error.spoken && error.message].find(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
    if (text && /expired/i.test(text)) return { kind: "expired" };
    if (text) return { kind: "message", message: text };
  }
  return { kind: "message", message: "Something went wrong. Try again." };
}

function isOAuthError(body: unknown, code: string): boolean {
  return Boolean(body && typeof body === "object" && (body as { error?: unknown }).error === code);
}
