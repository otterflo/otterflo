import { sanitizeArtboard } from "@otterflo/design";

/*
 * Copy as HTML (⌥⌘C, W110): the artboards' sanitized HTML, as the files hold it (bound elements
 * keep their placeholders; no live values leave this way), after a `<style>` with the kit's
 * variables so the `--brand-*` colors and fonts still resolve where it is pasted. In the browser
 * alone, with no server call.
 */

/** The HTML Copy as HTML puts on the clipboard. */
export function htmlForCopy(artboards: ReadonlyArray<{ html: string }>, kitCss: string): string {
  const boards = artboards.map((artboard) => sanitizeArtboard(artboard.html).html.trim()).filter(Boolean);
  const style = kitCss.trim() ? `<style>\n${kitCss.trim().replace(/<\/style/gi, "<\\/style")}\n</style>\n` : "";
  return `${style}${boards.join("\n\n")}\n`;
}

/** Puts HTML on the clipboard as HTML and as text. */
export async function copyHtml(html: string): Promise<void> {
  const ClipboardItemCtor = (globalThis as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
  if (ClipboardItemCtor && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItemCtor({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([html], { type: "text/plain" }),
        }),
      ]);
      return;
    } catch {
      // Some browsers take text only.
    }
  }
  await navigator.clipboard.writeText(html);
}
