import { Markdown } from "@/lib/markdown";

/**
 * An agent's answer (W04, W05) through the app's safe Markdown renderer (lib/markdown): no raw
 * HTML, links that open in a new tab, and no image that loads from outside the app.
 */
export function ChatMarkdown({ text, className }: { text: string; className?: string }) {
  return <Markdown text={text} className={className} />;
}
