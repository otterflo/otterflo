/*
 * How large Markdown reads. Apart from the renderer, so that what shows while that loads
 * (./index.tsx) has the same size without pulling it into the main bundle.
 */

/**
 * `compact`: the 14/20 of lists, cards and previews. `reading`: a whole text, 14 on a 22px line with
 * 12 between paragraphs and headings a step up. `chat`: what an agent wrote in a chat, the same on
 * 15/24, each paragraph and list in its own writing direction.
 */
export type MarkdownSize = "compact" | "reading" | "chat";

/** The body text of each size. */
export const MARKDOWN_BODY: Record<MarkdownSize, string> = {
  compact: "text-sm leading-5",
  reading: "text-reading tracking-[-0.01em]",
  chat: "text-[15px] leading-6 [unicode-bidi:plaintext]",
};

/** The size asked for; `reading` is short for `size="reading"`. */
export const markdownSize = ({ size, reading }: { size?: MarkdownSize; reading?: boolean }): MarkdownSize => size ?? (reading ? "reading" : "compact");
