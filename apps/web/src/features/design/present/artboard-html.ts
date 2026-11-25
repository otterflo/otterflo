/*
 * Drawing a sanitized artboard outside the canvas (Present): its `../assets/<name>` images
 * become the `blob:` URLs the design view loaded with the storage token, never in the file
 * (contracts/design.md, "Showing a design"). An asset that hasn't loaded draws nothing.
 */

const ASSET_NAME = "[A-Za-z0-9 ._-]{1,128}";
const SRC = new RegExp(`(\\ssrc\\s*=\\s*)(["'])(?:\\.\\./)?assets/(${ASSET_NAME})\\2`, "g");
const URL_REF = new RegExp(`url\\(\\s*(&quot;|["']?)(?:\\.\\./)?assets/(${ASSET_NAME})\\1\\s*\\)`, "g");

const escapeAttribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** The artboard's HTML with its assets pointing at loaded `blob:` URLs. */
export function withAssetUrls(html: string, assetUrl: (name: string) => string | undefined): string {
  return html
    .replace(SRC, (_whole, before: string, _quote: string, name: string) => {
      const url = assetUrl(name);
      return url ? `${before}"${escapeAttribute(url)}"` : `${before}""`;
    })
    .replace(URL_REF, (_whole, _quote: string, name: string) => {
      const url = assetUrl(name);
      // Unquoted, so it is safe inside a double-quoted style attribute: a blob: URL has no
      // spaces, quotes or parentheses.
      return url && /^blob:[^\s"'()\\]+$/.test(url) ? `url(${url})` : "none";
    });
}

/** The artboard's size from its root element's style, in px: what Present fits to the screen. */
export function artboardSize(tree: { width: number | null; height: number | null }, measured?: { width: number; height: number } | null): { width: number; height: number } {
  return {
    width: tree.width ?? measured?.width ?? 1080,
    height: tree.height ?? measured?.height ?? tree.width ?? 1080,
  };
}
