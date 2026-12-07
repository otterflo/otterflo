import { useRouter } from "@tanstack/react-router";
import { Fragment, useMemo, type MouseEvent, type ReactNode } from "react";
import type { Components } from "react-markdown";
import { inlineMarkdown, type InlinePart } from "@/lib/markdown/inline";
import { linkTarget } from "@/lib/markdown/urls";
import { ChatItemsProvider } from "@/features/chats/chat-markdown";
import { useChatItems } from "@/features/chats/item-cards/item-context";
import { itemFromHref, opensHere } from "@/features/chats/item-cards/item-links";
import { LinkedItem, PathItem } from "@/features/chats/item-cards/item-resolve";

/*
 * A run's summary as people read it, wherever it shows (a chat's run, a task's run card and
 * page, the run sheet, the end-of-run toast, a fix's sentence, an agent's report): the agent's own
 * words with the inline Markdown they use drawn (lib/markdown/inline.ts), line breaks kept. Its
 * links are real links (lib/markdown/urls.ts, `linkTarget`):
 * - A page of this workspace opens here, as an item named in a line does: the words as written,
 *   underlined, with the item's name and facts on hover (features/chats/item-cards). A file opens
 *   beside its chat when the summary is in one.
 * - A workspace path opens as its file or folder, when the tree has it.
 * - An https page elsewhere opens in a new tab, with no opener and no referrer.
 * - Anything else (plain http elsewhere, `javascript:`, a relative address) stays words.
 * The caller draws the box around it (its size, color and line breaks: `whitespace-pre-wrap`).
 */

/** How a link in a summary looks: the words as written, a quiet underline that darkens on hover and focus. */
export const SUMMARY_LINK_CLASS =
  "rounded-[3px] text-inherit underline decoration-border underline-offset-[3px] outline-none hover:text-foreground hover:decoration-current focus-visible:text-foreground focus-visible:decoration-current";

export function SummaryText({ text, go }: { text: string | null | undefined; go?: (path: string) => void }) {
  const parts = useMemo(() => inlineMarkdown(text ?? ""), [text]);
  if (!parts.length) return null;
  const body = <Parts parts={parts} go={go} />;
  // Items open as they do in a chat: the workspace's items, for summaries outside one.
  return hasLinks(parts) ? <ChatItemsProvider>{body}</ChatItemsProvider> : body;
}

function hasLinks(parts: readonly InlinePart[]): boolean {
  return parts.some((part) => part.kind === "link" || (part.kind !== "text" && part.kind !== "code" && hasLinks(part.children)));
}

function Parts({ parts, go }: { parts: readonly InlinePart[]; go?: (path: string) => void }) {
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>{draw(part, go)}</Fragment>
      ))}
    </>
  );
}

function draw(part: InlinePart, go?: (path: string) => void): ReactNode {
  switch (part.kind) {
    case "text":
      return part.text;
    case "code":
      return <code className="rounded-[4px] border border-border bg-muted px-1 py-px font-mono text-[0.92em]">{part.text}</code>;
    case "strong":
      return (
        <strong className="font-semibold">
          <Parts parts={part.children} go={go} />
        </strong>
      );
    case "em":
      return (
        <em>
          <Parts parts={part.children} go={go} />
        </em>
      );
    case "del":
      return (
        <del>
          <Parts parts={part.children} go={go} />
        </del>
      );
    case "link":
      return (
        <SummaryLink href={part.href} go={go}>
          <Parts parts={part.children} go={go} />
        </SummaryLink>
      );
  }
}

/**
 * One link of a summary, by where it leads. An item of the workspace opens where it opens from
 * the activity the tab shows (shell/open-item.ts, through the chat's items). Any other app page
 * opens here with `go`, else the router's. Outside both (a toast, which draws outside the
 * router), a plain click follows the link.
 */
export function SummaryLink({ href, go, children }: { href: string | undefined; go?: (path: string) => void; children: ReactNode }) {
  const items = useChatItems();
  const router = useRouter({ warn: false });
  const origin = globalThis.location?.origin ?? "";
  const target = linkTarget(href, origin);
  if (!target) return <>{children}</>;
  if (target.kind === "external") {
    return (
      <a href={target.href} target="_blank" rel="noopener noreferrer" title={target.href} className={SUMMARY_LINK_CLASS}>
        {children}
      </a>
    );
  }
  if (target.kind === "path") {
    // A workspace path is a place only once the tree says what is there.
    return items ? <PathItem path={target.path} shape="text" label={children} fallback={<>{children}</>} /> : <>{children}</>;
  }
  const open = go ?? (router ? (path: string) => void router.navigate({ href: path }) : undefined);
  const page = (
    <a href={target.path} onClick={(event: MouseEvent<HTMLAnchorElement>) => openPageHere(event, target.path, open)} className={SUMMARY_LINK_CLASS}>
      {children}
    </a>
  );
  const item = items ? itemFromHref(target.path, items.place) : null;
  return item ? <LinkedItem item={item} shape="text" label={children} fallback={page} /> : page;
}

/**
 * The app's Markdown parts (lib/markdown) with a summary's links, for a summary drawn in full: an
 * agent's report in its agents card (features/swarms/agents-card.tsx). Stable, as `Markdown` asks.
 */
export function summaryLinkParts(parts: Components): Components {
  return { ...parts, a: ({ href, children }) => <SummaryLink href={href}>{children}</SummaryLink> };
}

/** A plain click opens the page here; ⌘ or Ctrl, Shift, Alt and the other buttons are the browser's. */
export function openPageHere(event: MouseEvent<HTMLAnchorElement>, path: string, open: ((path: string) => void) | undefined): void {
  if (!open || !opensHere(event)) return;
  event.preventDefault();
  open(path);
}
