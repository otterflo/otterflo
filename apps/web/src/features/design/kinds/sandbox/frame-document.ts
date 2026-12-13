/*
 * The sandbox frame's document and its policies (docs/design.md, "The sandbox"). Plain strings, so
 * the Vite plugin (vite-plugins/kind-sandbox.ts) that serves and emits the page and the tests share
 * them. The plugin bundles frame/frame-main.ts into the one inline script and hashes it.
 */

/**
 * The page's own policy, in a `<meta>` tag so it holds wherever the file is served:
 * - no network at all (`connect-src 'none'`, and no source for images, fonts, styles or frames);
 * - one inline script, by its hash; `'unsafe-eval'` because runtimes turn a design's text into
 *   functions, and `'wasm-unsafe-eval'` for kernels compiled from bytes; neither reaches the app,
 *   whose own policy allows neither;
 * - workers from blob: only, which inherit this policy.
 */
export function framePolicy(scriptHash: string): string {
  return [
    "default-src 'none'",
    `script-src 'sha256-${scriptHash}' 'unsafe-eval' 'wasm-unsafe-eval'`,
    "worker-src blob:",
    "child-src blob:",
    "connect-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/**
 * What the server adds as headers, where it can (the dev server; .docker/web/nginx.conf): what a
 * meta tag can't say (`sandbox`, `frame-ancestors`), and the same walls again without the script's
 * hash, so a server needn't know it. Every policy must allow a request, so the meta tag's hash
 * still decides which inline script runs.
 */
export const FRAME_HEADER_POLICY = [
  "sandbox allow-scripts",
  "frame-ancestors 'self'",
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'",
  "worker-src blob:",
  "child-src blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export const FRAME_HEADERS: Record<string, string> = {
  "Content-Security-Policy": FRAME_HEADER_POLICY,
  "X-Frame-Options": "SAMEORIGIN",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-cache",
};

/** The page around the bundled frame script; `scriptHash` is its SHA-256, base64. */
export function frameDocument(script: string, scriptHash: string): string {
  if (/<\/script/i.test(script)) throw new Error("The sandbox frame's script can't contain </script>.");
  const policy = framePolicy(scriptHash).replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    '<meta name="referrer" content="no-referrer">',
    "<title>Otterflo design sandbox</title>",
    `<script>${script}</script>`,
    "</head>",
    "<body></body>",
    "</html>",
    "",
  ].join("\n");
}
