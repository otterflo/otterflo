import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { itemsTree, itemUrls, NOW, seedItems, SLUG, WORKSPACE_ID } from "@/features/chats/item-cards/fixtures";
import { type ChatItems, ChatItemsContext } from "@/features/chats/item-cards/item-context";
import type { RunEndNotice } from "../run-end";
import { RunEndToastView } from "../run-end-toast";
import { openPageHere, SUMMARY_LINK_CLASS, SummaryText } from "../summary-text";

/*
 * A run's summary as it renders (server-side, no browser): its links as links that open the file
 * here, safe links elsewhere, its inline Markdown drawn, and nothing of the markup left as text.
 */

const ORIGIN = "https://app.acme.example";
const URLS = itemUrls(ORIGIN);

beforeEach(() => {
  vi.stubGlobal("location", { origin: ORIGIN });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** A summary outside a chat (a task's page), or in one, with its items. */
function render(text: string, options: { chat?: boolean } = {}): string {
  const summary = createElement(SummaryText, { text });
  if (!options.chat) return renderToStaticMarkup(summary);
  const client = new QueryClient();
  seedItems(client);
  const items: ChatItems = {
    workspaceId: WORKSPACE_ID,
    place: { origin: ORIGIN, slug: SLUG },
    chatId: "chat-here",
    open: () => undefined,
    now: NOW,
    tree: itemsTree(),
  };
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ChatItemsContext.Provider, { value: items }, summary)));
}

const FILE_PATH = new URL(URLS.file!).pathname;

describe("a run's summary", () => {
  it("shows the link it wrote as a link that opens the file here, never as markup", () => {
    const html = render(`I wrote [Launch plan.md](${URLS.file}) and left the rest.`);
    expect(html).toBe(`I wrote <a href="${FILE_PATH}" class="${SUMMARY_LINK_CLASS}">Launch plan.md</a> and left the rest.`);
    expect(html).not.toContain("](");
    // Opened here, with the router: no new tab.
    expect(html).not.toContain("target=");
  });

  it("in a chat, shows a workspace item as the words it wrote, with the item's name and facts on hover", () => {
    const html = render(`Wrote [the plan](${URLS.file}) for [the task](${URLS.task}).`, { chat: true });
    // The link is where it opens (shell/open-item.ts): the file beside the chat it was named in.
    expect(html).toContain(`Wrote <a href="${FILE_PATH}?chat=chat-here" data-item-text="file" title="Launch plan.md · /Marketing/campaigns/Launch plan.md"`);
    expect(html).toContain('<a href="/w/acme/tasks/MKT-1/find-10-social-media-videos-for-marketing-inspiration" data-item-text="task"');
    expect(html).toMatch(/>the plan<\/a> for <a [^>]+>the task<\/a>\.$/);
    // A workspace path it named opens its file once the tree has it; outside a chat it stays words.
    const path = render("Kept [the plan](/Marketing/campaigns/Launch%20plan.md).", { chat: true });
    expect(path).toContain('data-item-text="file"');
    expect(path).toContain(">the plan</a>");
    expect(render("Kept [the plan](/Marketing/campaigns/Launch%20plan.md).")).toBe("Kept the plan.");
    // A path the tree doesn't have stays words.
    expect(render("Kept [old notes](/Marketing/old/notes.md).", { chat: true })).toBe("Kept old notes.");
  });

  it("opens an https page elsewhere in a new tab with no opener, and lets nothing else lead anywhere", () => {
    const html = render("See [the docs](https://acme.example/docs) or https://acme.example/faq.");
    expect(html).toContain('<a href="https://acme.example/docs" target="_blank" rel="noopener noreferrer" title="https://acme.example/docs"');
    expect(html).toContain('<a href="https://acme.example/faq" target="_blank" rel="noopener noreferrer" title="https://acme.example/faq"');
    expect(html).toContain(">the docs</a>");
    expect(html).toMatch(/>https:\/\/acme\.example\/faq<\/a>\.$/);
    for (const [written, words] of [
      ["Read [the page](http://acme.example/page).", "Read the page."],
      ["Click [here](javascript:alert(1)).", "Click here."],
      ["Mail [Sam](mailto:sam@acme.example).", "Mail Sam."],
      ["Open [notes](notes.md).", "Open notes."],
    ]) {
      expect(render(written!)).toBe(words);
    }
  });

  it("draws the inline Markdown it uses and keeps its lines and everything else as written", () => {
    expect(render("**Done.** Fixed *two* typos, ~~three~~, in `README.md`.")).toBe(
      '<strong class="font-semibold">Done.</strong> Fixed <em>two</em> typos, <del>three</del>, in <code class="rounded-[4px] border border-border bg-muted px-1 py-px font-mono text-[0.92em]">README.md</code>.',
    );
    expect(render("Done:\n- Drafted the email\nNot saved: /Marketing/q4_plan.md (too large)")).toBe(
      "Done:\n- Drafted the email\nNot saved: /Marketing/q4_plan.md (too large)",
    );
    expect(render("<b>not bold</b>")).toBe("&lt;b&gt;not bold&lt;/b&gt;");
    expect(render("")).toBe("");
  });

  it("opens a page here on a plain click; ⌘, Ctrl, Shift and the middle button keep the browser's", () => {
    const click = (extra: Partial<MouseEvent<HTMLAnchorElement>> = {}) => {
      const done = { prevented: false };
      const event = {
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        defaultPrevented: false,
        preventDefault: () => {
          done.prevented = true;
        },
        ...extra,
      } as unknown as MouseEvent<HTMLAnchorElement>;
      return { event, done };
    };
    const opened: string[] = [];
    const plain = click();
    openPageHere(plain.event, FILE_PATH, (path) => opened.push(path));
    expect(opened).toEqual([FILE_PATH]);
    expect(plain.done.prevented).toBe(true);
    for (const extra of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      const other = click(extra);
      openPageHere(other.event, FILE_PATH, (path) => opened.push(path));
      expect(other.done.prevented).toBe(false);
    }
    // With nothing to open it here (outside the app's router), the browser follows the link.
    const bare = click();
    openPageHere(bare.event, FILE_PATH, undefined);
    expect(bare.done.prevented).toBe(false);
    expect(opened).toHaveLength(1);
  });

  it("shows the run's words in the end-of-run toast with the same links", () => {
    const notice: RunEndNotice = {
      runId: "run-1",
      kind: "fix",
      outcome: "unfixed",
      title: "Otterflo couldn't fix Launch plan.md",
      reason: `I left [Launch plan.md](${URLS.file}) as it is: see **the note**.`,
      agentName: "Otterflo",
      changedFiles: [],
      chatId: null,
      taskId: null,
      path: "/Marketing/campaigns/Launch plan.md",
      runTitle: "Launch plan.md",
    };
    const html = renderToStaticMarkup(
      createElement(RunEndToastView, { notice, waiting: [], onOpen: () => {}, onKeepAll: () => {}, onRewindAll: () => {}, onGo: () => {} }),
    );
    expect(html).toContain(`I left <a href="${FILE_PATH}"`);
    expect(html).toContain('<strong class="font-semibold">the note</strong>');
    expect(html).not.toContain("](");
  });
});
