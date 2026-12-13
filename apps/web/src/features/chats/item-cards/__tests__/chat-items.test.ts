import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, isValidElement, type MouseEvent, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { compactId } from "@/lib/links";
import { markdownComponents, markdownElement } from "@/lib/markdown/renderer";
import { CurrentActivityContext } from "@/shell/open-item";
import { chatItemParts, itemPlugins } from "../chat-items";
import { type ChatItems, ChatItemsContext } from "../item-context";
import { ItemCard, ItemChip } from "../item-card";
import { CHAT, IDS, itemsTree, itemUrls, NOW, PROJECT, seedItems, seedMissingTask, SLUG, TASK, TEAMS, WORKSPACE_ID } from "../fixtures";
import { chatFacts, nodeFacts, projectFacts, routineFacts, taskFacts } from "../item-views";

/*
 * Chat answers with item cards, as they render (server-side, no browser): which links become
 * cards and chips, what each says, the fallbacks, and what stays as it was written.
 */

const ORIGIN = "https://app.acme.example";
const URLS = itemUrls(ORIGIN);
const parts = chatItemParts(markdownComponents({ policy: { origins: [ORIGIN] }, base: ORIGIN }));
const plugins = itemPlugins({ origin: ORIGIN, slug: SLUG }, new Set(TEAMS.map((team) => team.key)));

function render(text: string, options: { seed?: boolean; tree?: boolean; from?: string } = {}): string {
  const client = new QueryClient();
  if (options.seed !== false) seedItems(client);
  seedMissingTask(client, "MKT-404");
  const items: ChatItems = {
    workspaceId: WORKSPACE_ID,
    place: { origin: ORIGIN, slug: SLUG },
    chatId: "chat-here",
    open: () => undefined,
    now: NOW,
    ...(options.tree === false ? {} : { tree: itemsTree() }),
  };
  const answer = createElement(ChatItemsContext.Provider, { value: items }, markdownElement(text, parts, plugins));
  // The activity the tab shows: the chat in the Files tab, or on its own in Chats.
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(CurrentActivityContext.Provider, { value: options.from ?? null }, answer)));
}

const cards = (html: string) => [...html.matchAll(/data-item-card="([^"]+)"/g)].map((match) => match[1]);
const chips = (html: string) => [...html.matchAll(/data-item-chip="([^"]+)"/g)].map((match) => match[1]);

describe("cards and chips in a chat answer", () => {
  it("shows a link alone in its paragraph as a card, one in a sentence as a chip", () => {
    const alone = render(`I found it:\n\n[MKT-1 Find 10 social media videos](${URLS.task})`);
    expect(cards(alone)).toEqual(["task"]);
    expect(chips(alone)).toEqual([]);
    const inline = render(`It's [MKT-1 Find 10 social media videos](${URLS.task}), assigned to Sam.`);
    expect(chips(inline)).toEqual(["task"]);
    expect(cards(inline)).toEqual([]);
  });

  it("shows every kind, each as its own card", () => {
    const text = [URLS.task, URLS.project, URLS.design, URLS.file, URLS.folder, URLS.chat, URLS.routine, URLS.plugin, URLS.account, URLS.table]
      .map((url, index) => `- [item ${index}](${url})`)
      .join("\n");
    expect(cards(render(text))).toEqual(["task", "project", "design", "file", "folder", "chat", "routine", "plugin", "plugin", "table"]);
  });

  it("says what each item is: a task's status, assignee, due date and priority; a project's overview", () => {
    const html = render(`[MKT-1](${URLS.task})\n\n[Spring launch](${URLS.project})\n\n[Social posts](${URLS.design})`);
    expect(html).toContain("Find 10 social media videos for marketing inspiration");
    expect(html).toContain("In progress · Sam Taylor · Due Dec 4 · High");
    expect(html).toContain("Project overview");
    expect(html).toContain("3 artboards");
    // A plain link that opens in this tab: no new tab, no referrer games.
    expect(html).toContain(`href="/w/acme/tasks/MKT-1/find-10-social-media-videos-for-marketing-inspiration"`);
    expect(html).not.toMatch(/data-item-card="task"[^>]*target=/);
  });

  it("gives a project's card View tasks, its Tasks tab, and its chip its team and progress", () => {
    const card = render(`[Spring launch](${URLS.project})`, { from: "chats" });
    expect(card).toMatch(new RegExp(`href="/w/acme/projects/spring-launch-${compactId(PROJECT.id)}\\?tab=tasks"[^>]*>View tasks</a>`));
    const chip = render(`It's in [Spring launch](${URLS.project}).`);
    expect(chip).toContain("Spring launch · Marketing · 3/7 tasks");
    expect(chip).not.toContain("View tasks");
  });

  it("shows another workspace's link and another site's as plain links", () => {
    const html = render(`[Acme Labs' task](${ORIGIN}/w/acme-labs/tasks/MKT-1)\n\n[Docs](https://acme.example/docs)`);
    expect(cards(html)).toEqual([]);
    expect(chips(html)).toEqual([]);
    expect(html).toContain(`href="${ORIGIN}/w/acme-labs/tasks/MKT-1" target="_blank"`);
    expect(html).toContain('href="https://acme.example/docs" target="_blank"');
  });

  it("shows a skeleton of the same shape while an item loads", () => {
    const html = render(`[MKT-1](${URLS.task})\n\nSee [MKT-1](${URLS.task}).`, { seed: false });
    expect(cards(html)).toEqual(["loading"]);
    expect(chips(html)).toEqual(["loading"]);
    expect(html).toContain('aria-busy="true"');
  });

  it("falls back to the link as written for an item that is missing or can't be seen, never an error", () => {
    const html = render(`[MKT-404 Gone](${URLS.missing})\n\nSee [Old notes.md](${URLS.missingFile}).`);
    expect(cards(html)).toEqual([]);
    expect(chips(html)).toEqual([]);
    expect(html).toContain(`href="${URLS.missing}" target="_blank" rel="noreferrer noopener">MKT-404 Gone</a>`);
    expect(html).toContain(`>Old notes.md</a>`);
    expect(html).not.toMatch(/error|not found/i);
  });
});

describe("where an item opens from the chat (shell/open-item.ts)", () => {
  const hrefs = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*data-item-(?:card|chip)=/g)].map((match) => match[1]!.replace(/&amp;/g, "&"));
  const text = [URLS.task, URLS.design, URLS.file, URLS.folder, URLS.chat, URLS.project, URLS.routine].map((url, index) => `- [item ${index}](${url})`).join("\n");
  const hex = (id: string) => compactId(id);

  it("stays in Files for a chat in the Files tab: a task's page, a design's editor, files beside the chat, a chat beside the file", () => {
    expect(hrefs(render(text, { from: "files" }))).toEqual([
      `/w/acme/files/mkt-1-find-10-social-media-videos-for-marketing-inspiration-${hex(IDS.taskFile)}?chat=chat-here`,
      `/w/acme/files/social-posts-${hex(IDS.socialPosts)}?chat=chat-here`,
      `/w/acme/files/launch-plan-${hex(IDS.launchPlan)}?chat=chat-here`,
      // A folder shows in Files' tree; its link is its own address.
      `/w/acme/files/campaigns-${hex(IDS.campaigns)}`,
      `/w/acme?chat=${CHAT.id}`,
      `/w/acme/files/spring-launch-${hex(IDS.springLaunch)}`,
      // Files can't show a routine: Routines.
      `/w/acme/routines/weekly-digest-${hex(IDS.routine)}`,
    ]);
  });

  it("opens each in its own activity from Chats: a task in Tasks, a design in Design, files in Files beside the chat", () => {
    expect(hrefs(render(text, { from: "chats" }))).toEqual([
      "/w/acme/tasks/MKT-1/find-10-social-media-videos-for-marketing-inspiration",
      `/w/acme/design/social-posts-${hex(IDS.socialPosts)}`,
      `/w/acme/files/launch-plan-${hex(IDS.launchPlan)}?chat=chat-here`,
      `/w/acme/files/campaigns-${hex(IDS.campaigns)}?chat=chat-here`,
      `/w/acme/chats/q4-renewals-${hex(IDS.chat)}`,
      `/w/acme/projects/spring-launch-${hex(IDS.project)}`,
      `/w/acme/routines/weekly-digest-${hex(IDS.routine)}`,
    ]);
  });

  it("from the Tasks tab (a run card on a task page): a task in Tasks, a file in Files, a design in Design", () => {
    const html = render(`[MKT-1](${URLS.task}) and [Launch plan.md](${URLS.file}) and [Social posts](${URLS.design})`, { from: "tasks" });
    expect(hrefs(html)).toEqual([
      "/w/acme/tasks/MKT-1/find-10-social-media-videos-for-marketing-inspiration",
      `/w/acme/files/launch-plan-${hex(IDS.launchPlan)}?chat=chat-here`,
      `/w/acme/design/social-posts-${hex(IDS.socialPosts)}`,
    ]);
  });
});

describe("fallbacks for agents that don't link", () => {
  it("turns a team's task key into a chip when it is a task, and leaves it as text when not", () => {
    const html = render("It's MKT-1. MKT-404 is gone, and COVID-19 is not a task.");
    expect(chips(html)).toEqual(["task"]);
    expect(html).toContain("MKT-404 is gone, and COVID-19 is not a task.");
  });

  it("turns inline code that is a path in the tree into a chip of its kind", () => {
    const html = render(
      "In `/Marketing/tasks/MKT-1 Find 10 social media videos for marketing inspiration.md`, `/Marketing/projects/Spring launch`, " +
        "`/Marketing/projects/Spring launch/Social posts`, `/Marketing/campaigns/Launch plan.md` and `/Marketing/campaigns`.",
    );
    expect(chips(html)).toEqual(["task", "project", "design", "file", "folder"]);
  });

  it("leaves a path that isn't in the tree as code", () => {
    const html = render("See `/Marketing/old/plan.md` and `npm test`.");
    expect(chips(html)).toEqual([]);
    expect(html).toContain("<code");
    expect(html).toContain("/Marketing/old/plan.md</code>");
  });
});

describe("clicks", () => {
  /** A click as React hands it over, with what the handler did to it. */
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
  type Anchor = ReactElement<{ href: string; onClick: (event: MouseEvent<HTMLAnchorElement>) => void }>;
  /** The item's link: the chip itself, or the card's name, whose link covers the card. */
  const linkIn = (node: unknown): Anchor | null => {
    if (Array.isArray(node)) return node.map(linkIn).find(Boolean) ?? null;
    if (!isValidElement(node)) return null;
    if (node.type === "a") return node as Anchor;
    return linkIn((node.props as { children?: unknown }).children);
  };
  const anchorOf = (element: ReactElement): Anchor => {
    const anchor = linkIn((element.type as (props: unknown) => ReactElement)(element.props));
    if (!anchor) throw new Error("Not a link.");
    return anchor;
  };

  for (const shape of [ItemCard, ItemChip]) {
    it(`${shape.name}: a plain click opens the item here; ⌘, Ctrl and the middle button keep the browser's new tab`, () => {
      const opened: string[] = [];
      const href = "/w/acme/tasks/MKT-1";
      const anchor = anchorOf(createElement(shape, { href, icon: null, facts: taskFacts(TASK, NOW), onOpen: () => opened.push(href) }));
      expect(anchor.props.href).toBe(href);

      const plain = click();
      anchor.props.onClick(plain.event);
      expect(opened).toEqual([href]);
      expect(plain.done.prevented).toBe(true);

      for (const extra of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
        const other = click(extra);
        anchor.props.onClick(other.event);
        expect(other.done.prevented).toBe(false);
      }
      expect(opened).toHaveLength(1);
    });
  }
});

describe("what a card says", () => {
  it("leaves out the facts that aren't set", () => {
    expect(taskFacts({ id: "MKT-2", title: "Draft launch emails", status: "todo", assignee: null, due: null, priority: "none" }, NOW)).toEqual({
      kind: "task",
      prefix: "MKT-2",
      title: "Draft launch emails",
      meta: ["Todo"],
    });
    expect(projectFacts({ ...PROJECT, progress: { done: 0, total: 0 } }, null).meta).toEqual(["No tasks"]);
    expect(chatFacts({ title: null, updatedAt: new Date(NOW.getTime() - 86_400_000).toISOString() }, NOW)).toEqual({ kind: "chat", title: "New chat", meta: ["Active yesterday"] });
    expect(routineFacts({ name: "Weekly digest", state: "paused", triggers: [] })).toEqual({ kind: "routine", title: "Weekly digest", meta: ["Paused", "No trigger"] });
  });

  it("gives a file its path and a design its artboards", () => {
    const tree = itemsTree();
    expect(nodeFacts(tree.nodes.get(IDS.launchPlan)!, tree)).toEqual({ kind: "file", title: "Launch plan.md", meta: ["/Marketing/campaigns/Launch plan.md"] });
    expect(nodeFacts(tree.nodes.get(IDS.campaigns)!, tree)).toEqual({ kind: "folder", title: "campaigns", meta: ["/Marketing/campaigns"] });
    expect(nodeFacts(tree.nodes.get(IDS.socialPosts)!, tree)).toEqual({ kind: "design", title: "Social posts", meta: ["3 artboards"] });
  });
});
