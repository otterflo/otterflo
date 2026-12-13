/**
 * The Content-Security-Policy of production builds. vite.config.ts writes it into index.html as
 * a `<meta>` tag, so it holds wherever the static bundle is served. Dev builds go without it:
 * Vite's dev server injects an inline React Refresh script and talks to its own HMR socket.
 *
 * - Scripts come from the app itself only, and plugins (`object`, `embed`) never load. The one
 *   exception is Cloudflare Turnstile on sign-up (contracts/product-api.md, "Turnstile"): its
 *   script and its frame, from challenges.cloudflare.com only.
 * - Images, fetches and the change feed's WebSocket reach the app, the product API and storage
 *   only, so a picture in a document or a chat can't carry data to another server. Images may
 *   also come from Google's profile picture hosts, for people who sign in with Google.
 * - Frames show the app's own pages (the CAD and PCB sandbox, /kind-sandbox.html, which has a
 *   policy of its own: features/design/kinds/sandbox), `blob:` URLs (the PDF preview, which is
 *   always typed `application/pdf`), and Turnstile's frame.
 *
 * A `<meta>` policy can't set `frame-ancestors`; the host serving the bundle sends that header.
 */
/**
 * Where profile pictures come from for people who sign in with Google. Microsoft sign-in stores
 * no picture. A new provider's picture host goes here too, or its people show initials instead.
 */
/** Cloudflare Turnstile's script and frame (features/auth/turnstile-client.ts). */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

const AVATAR_ORIGINS = [
  "https://lh3.googleusercontent.com",
  "https://lh4.googleusercontent.com",
  "https://lh5.googleusercontent.com",
  "https://lh6.googleusercontent.com",
];

export function contentSecurityPolicy({ apiUrl, storageUrl }: { apiUrl: string; storageUrl: string }): string {
  const api = new URL(apiUrl).origin;
  const storage = new URL(storageUrl).origin;
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", TURNSTILE_ORIGIN]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ["connect-src", ["'self'", api, storage, socketOrigin(storage)]],
    ["img-src", ["'self'", "data:", "blob:", api, storage, ...AVATAR_ORIGINS]],
    ["font-src", ["'self'", "data:"]],
    // Libraries add <style> tags at run time (toasts, for one).
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["frame-src", ["'self'", "blob:", TURNSTILE_ORIGIN]],
  ];
  return directives.map(([name, sources]) => `${name} ${[...new Set(sources)].join(" ")}`).join("; ");
}

/**
 * The API and storage URLs a production build is for, from its `VITE_*` variables. The policy
 * lets the app reach only those origins, and the app takes the storage URL from each storage
 * token at run time, so a build that fell back to the localhost defaults would block every API
 * and storage call. Without both, the build stops and says what to set.
 */
export function productionUrls(env: Record<string, string | undefined>): { apiUrl: string; storageUrl: string } {
  const apiUrl = env.VITE_API_URL?.trim();
  const storageUrl = env.VITE_STORAGE_URL?.trim();
  const missing = [
    apiUrl ? null : "VITE_API_URL (the product API's public URL)",
    storageUrl ? null : "VITE_STORAGE_URL (the storage service's public URL, the one the API hands out with storage tokens)",
  ].filter(Boolean);
  if (!apiUrl || !storageUrl) {
    throw new Error(
      `A production build of the web app needs ${missing.join(" and ")}. Its Content-Security-Policy ` +
        "only lets the app reach the origins it was built for. Set them in the environment or in apps/web/.env.production.",
    );
  }
  return { apiUrl, storageUrl };
}

/** `https://storage.example.com` → `wss://storage.example.com`. */
function socketOrigin(origin: string): string {
  const url = new URL(origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.origin;
}

const CHARSET = /<meta charset="[^"]*"\s*\/?>/i;

/**
 * Puts the policy into a built index.html, right after the charset and before any script.
 * Throws when the page has no charset tag, so a build never ships without its policy.
 */
export function withContentSecurityPolicy(html: string, policy: string): string {
  const charset = CHARSET.exec(html);
  if (!charset) throw new Error("index.html needs <meta charset> for the Content-Security-Policy to follow");
  const tag = `<meta http-equiv="Content-Security-Policy" content="${policy.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}" />`;
  const end = charset.index + charset[0].length;
  const firstScript = html.search(/<script\b/i);
  if (firstScript !== -1 && firstScript < end) throw new Error("index.html loads a script before <meta charset>");
  return `${html.slice(0, end)}\n    ${tag}${html.slice(end)}`;
}
