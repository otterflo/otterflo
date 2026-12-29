import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, isValidElement, type MouseEvent, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { compactId } from "@/lib/links";
import { markdownComponents, markdownElement } from "@/lib/markdown/renderer";
import { CurrentActivityContext } from "@/shell/open-item";
import { chatItemParts, itemPlugins } from "../chat-items";
import { type ChatItems, ChatItemsContext } from "../item-context";
import { ItemMention } from "../item-card";
import { CHAT, IDS, itemsTree, itemUrls, NOW, PROJECT, seedForbiddenTask, seedItems, seedMissingTask, SLUG, TASK, TEAMS, WORKSPACE_ID } from "../fixtures";
import { chatFacts, nodeFacts, projectFacts, routineFacts, taskFacts } from "../item-views";

/*
 * Chat answers with records, as they render (server-side, no browser): which links become record
 * rows and which mentions, what each row says closed and open, the states, and what stays as it
 * was written.
 */

const ORIGIN = "https://app.acme.example";
const U = itemUrls(ORIGIN);
const parts = chatItemParts(markdownComponents({ policy: { origins: [ORIGIN] }, base: ORIGIN }));
const plugins = itemPlugins({ origin: ORIGIN, slug: SLUG }, new Set(TEAMS.map((team) => team.key)));

function render(text: string, options: { seed?: boolean; tree?: boolean; from?: string } = {}): string {
  const client = new QueryClient();
  if (options.seed !== false) seedItems(client);
  seedMissingTask(client, "MKT-404");
  seedForbiddenTask(client, "FIN-4");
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

const decode = (text: string) => text.replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
const rows = (html: string) => [...html.matchAll(/data-record-kind="([^"]+)"/g)].map((match) => match[1]);
const mentions = (html: string) => [...html.matchAll(/data-item-mention="([^"]+)"/g)].map((match) => match[1]);
const expanded = (html: string) => [...html.matchAll(/aria-expanded="(true|false)"/g)].map((match) => match[1]);
const text = (html: string) => decode(html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));
const one = (url: string | undefined, note = "A note.") => `- [record](${url}) ${note}`;

describe("record rows in a chat answer", () => {
  it("shows a list of record links as one card, a row each, and a link in a sentence as a mention", () => {
    const list = render(`- [MKT-1](${U.task})\n- [Launch plan.md](${U.file})`);
    expect(list).toContain("data-record-list");
    expect(rows(list)).toEqual(["task", "file"]);
    expect(mentions(list)).toEqual([]);
    const inline = render(`It's [MKT-1 Find 10 social media videos](${U.task}), assigned to Sam.`);
    expect(mentions(inline)).toEqual(["task"]);
    expect(rows(inline)).toEqual([]);
  });

  it("shows every kind as its own row", () => {
    const text = [U.task, U.project, U.design, U.file, U.folder, U.chat, U.routine, U.plugin, U.account, U.table].map((url, index) => `- [item ${index}](${url})`).join("\n");
    expect(rows(render(text))).toEqual(["task", "project", "design", "file", "folder", "chat", "routine", "plugin", "plugin", "table"]);
  });

  it("says each record's name, then what else matters, the fact that counts last", () => {
    // A time names its zone only to someone whose own clock is in another one.
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone === "UTC" ? "" : " UTC";
    const html = text(
      render(
        [U.task, U["MKT-11"], U["MKT-4"], U["MKT-5"], U["MKT-6"], U.project, U.folder, U.chat, U.routine, U.plugin, U.table]
          .map((url, index) => `- [item ${index}](${url})`)
          .join("\n"),
      ),
    );
    for (const words of [
      "Find 10 social media videos for marketing inspiration MKT-1 · Due Fri, Dec 4",
      "Draft the sensor install guide MKT-11 · Working",
      "Check the product overview MKT-4 · Run failed",
      "Export the spring launch STEP files MKT-5 · Done Dec 2",
      "Old banner draft MKT-6 · Canceled",
      "Spring launch Marketing · 3/7 tasks",
      "campaigns Marketing · 4 items",
      `Weekly digest Mondays, 9:00 AM${zone} · Next Mon`,
      "Prod database Postgres · Connected",
      "public.contacts Prod database · 1,284 rows",
    ]) {
      expect(html).toContain(words);
    }
    // A chat with others in it: how many, and when it last moved, by the clock.
    expect(html).toMatch(/Q4 renewals 3 people · \d{1,2}:\d\d [AP]M/);
  });

  it("marks a failed run and a late task in red, and nothing else", () => {
    const red = (html: string) => [...html.matchAll(/text-destructive">([^<]+)</g)].map((match) => match[1]);
    const list = [U["MKT-4"], U["MKT-12"], U["MKT-13"], U.task, U.plugin, U.routine].map((url, index) => `- [item ${index}](${url})`).join("\n");
    expect(red(render(list))).toEqual(["Run failed", "3 days late"]);
  });

  it("shows a range as one row: the words its titles share, its keys, how many", () => {
    const html = render(`- [MKT-7](${U["MKT-7"]}) – [MKT-10](${U["MKT-10"]})\n- [MKT-2](${U["MKT-2"]})`);
    expect(rows(html)).toEqual(["task-range", "task"]);
    expect(text(html)).toContain("Swarm test (retry): check the product overview MKT-7 – MKT-10 · 4 tasks");
  });
});

describe("open and closed", () => {
  it("keeps rows closed, and opens the one row of a one-record answer", () => {
    const two = render(`- [MKT-1](${U.task}) The videos are in.\n- [MKT-2](${U["MKT-2"]})`);
    expect(expanded(two)).toEqual(["false", "false"]);
    expect(two).not.toContain("data-record-panel");
    expect(two).not.toContain("The videos are in.");
    const single = render(`Done:\n\n- [MKT-1](${U.task}) The videos are in.`);
    expect(expanded(single)).toEqual(["true"]);
    expect(single).toContain("data-record-panel");
    expect(single).toMatch(/aria-controls="([^"]+)"[\s\S]*id="\1" data-record-panel/);
    expect(text(single)).toContain("The videos are in.");
    expect(single).toMatch(/data-record-action="primary"[^>]*>Open task</);
  });

  it("shows a task in review with the pictures its run changed, and Open task", () => {
    const html = text(render(one(U["MKT-3"], "Three renders are ready.")));
    expect(html).toContain("Three renders are ready.");
    expect(html).toContain("hero-front.png rear-logo.png brand.png");
    expect(html).toContain("Open task");
    expect(html).toContain("Spring launch · Updated");
  });

  it("shows a task whose run failed with the failure, and See the run", () => {
    const html = render(one(U["MKT-4"], "It failed before it started."));
    expect(html).toContain('role="note"');
    expect(text(html)).toContain("The repo checkout failed fatal: could not read from remote repository (exit 128) · Tue");
    expect(html).toMatch(/data-record-action="primary"[^>]*>See the run</);
  });

  it("shows a range's tasks as rows of their own, each a link, with what each title adds", () => {
    const html = render(`- [MKT-7](${U["MKT-7"]}) – [MKT-10](${U["MKT-10"]}) Each checks one team's docs.`);
    expect(text(html)).toContain("Each checks one team's docs.");
    expect([...html.matchAll(/data-record-sub=""><a href="([^"]+)"/g)].map((match) => match[1])).toEqual(
      ["MKT-7", "MKT-8", "MKT-9", "MKT-10"].map((key) => expect.stringContaining(`/w/acme/tasks/${key}/`)),
    );
    expect(text(html)).toMatch(/Marketing MKT-7 · In review .* Product MKT-10 · Working/);
  });

  it("shows a project's tasks split by where they stand, View tasks and Open project", () => {
    const html = render(one(U.project), { from: "chats" });
    expect(text(html)).toContain("3 done 1 in review 2 in progress 1 to do");
    expect(html).toMatch(new RegExp(`href="/w/acme/projects/spring-launch-${compactId(PROJECT.id)}\\?tab=tasks"[^>]*>View tasks</a>`));
    expect(html).toMatch(/data-record-action="secondary"[^>]*>Open project</);
    expect(text(html)).toContain("Dana Brooks leads · Due Mar 1, 2027");
  });

  it("shows a CAD model by its kind, and a canvas design by its artboards", () => {
    const cad = text(render(one(U.cad)));
    expect(cad).toMatch(/Acme sensor CAD model · Built \d{1,2}:\d\d [AP]M/);
    expect(cad).toContain("Open design");
    expect(cad).not.toContain("Download");
    expect(text(render(`- [x](${U.design})\n- [y](${U.cad})`))).toMatch(/Social posts 3 artboards · Edited \d{1,2}:\d\d [AP]M/);
  });

  it("shows a page's first lines and its words, a folder's first children, a chat's last message", () => {
    const file = text(render(one(U.file)));
    expect(file).toContain("Spring launch plan Launch week runs Mar 30 to Apr 3.");
    expect(file).toMatch(/Open file .*\d+ words/);
    const folder = text(render(one(U.folder)));
    expect(folder).toMatch(/brand\.png Wed hero-front\.png \d{1,2}:\d\d [AP]M Launch plan\.md Wed rear-logo\.png \d{1,2}:\d\d [AP]M/);
    expect(folder).toContain("Open folder");
    const chat = text(render(one(U.chat)));
    expect(chat).toContain("Dana Brooks · last message Acme signed. Can someone draft the renewal note for the other two?");
  });

  it("shows a routine's last runs, a plugin's rules, a table's first rows", () => {
    const routine = render(one(U.routine));
    expect(text(routine)).toContain("Last 6 runs · 1 failed, last Nov 23 · next Dec 7");
    expect([...routine.matchAll(/data-run-ok="(true|false)"/g)].map((match) => match[1])).toEqual(["true", "true", "true", "true", "false", "true"]);
    const plugin = text(render(one(U.plugin)));
    // In the words its own page has for a rule.
    expect(plugin).toContain("Reads Always allow Changes Ask first Tables 14 Connected by Sam Taylor");
    expect(plugin).toMatch(/Checked \d{1,2}:\d\d [AP]M/);
    const table = text(render(one(U.table)));
    expect(table).toContain("name email last_emailed Alex Morgan alex@acme.example 2026-08-14");
    expect(table).toContain("Open table");
  });
});

describe("states", () => {
  it("shows a row's size while a record loads", () => {
    const html = render(`- [MKT-1](${U.task})\n- [MKT-2](${U["MKT-2"]})\n\nSee [MKT-1](${U.task}).`, { seed: false });
    expect(rows(html)).toEqual(["loading", "loading"]);
    expect(mentions(html)).toEqual(["loading"]);
    expect(html).toContain('aria-busy="true"');
  });

  it("shows a task the API says the person may not see as not shared, with its team, and never opens it", () => {
    const html = render(`- [FIN-4 Budget](${U.forbidden})\n- [MKT-2](${U["MKT-2"]})`);
    expect(rows(html)).toEqual(["locked", "task"]);
    expect(text(html)).toContain("Not shared with you FIN-4 · Finance");
    expect(expanded(html)).toEqual(["false"]);
  });

  it("shows a record that is missing as the link and note as written, never an error", () => {
    const html = render(`- [MKT-404 Gone](${U.missing}) It was deleted.\n- [MKT-2](${U["MKT-2"]})`);
    expect(rows(html)).toEqual(["written", "task"]);
    expect(html).toContain(`href="${U.missing}" target="_blank" rel="noreferrer noopener">MKT-404 Gone</a>`);
    expect(text(html)).toContain("It was deleted.");
    expect(html).not.toMatch(/error|not found/i);
  });

  it("shows another workspace's link and another site's as plain links", () => {
    const html = render(`[Acme Labs' task](${ORIGIN}/w/acme-labs/tasks/MKT-1)\n\n[Docs](https://acme.example/docs)`);
    expect(rows(html)).toEqual([]);
    expect(mentions(html)).toEqual([]);
    expect(html).toContain(`href="${ORIGIN}/w/acme-labs/tasks/MKT-1" target="_blank"`);
  });
});

describe("mentions", () => {
  it("shows a task by its status and key, anything else by its name, unboxed, its facts in the hover card", () => {
    const html = render(`It's [the task](${U.task}) in [Spring launch](${U.project}), see [Launch plan.md](${U.file}).`);
    expect(mentions(html)).toEqual(["task", "project", "file"]);
    expect(html).toMatch(/data-item-mention="task"[^>]*>.*data-status="in_progress".*<span class="truncate[^"]*">MKT-1<\/span>/);
    expect(decode(html)).toContain('aria-description="MKT-1 Find 10 social media videos for marketing inspiration · In progress · Sam Taylor · Due Dec 4 · High"');
    expect(decode(html)).toContain('aria-description="Spring launch · Marketing · 3/7 tasks"');
    // The card says what the link doesn't: a task's title, since only its ID shows.
    expect(decode(html)).toContain('data-item-tip="Find 10 social media videos for marketing inspiration" data-item-tip-meta="In progress · Sam Taylor · Due Dec 4 · High"');
    expect(html).toContain('data-item-tip="" data-item-tip-meta="/Marketing/campaigns/Launch plan.md"');
    expect(html).not.toMatch(/data-item-mention="[^"]+"[^>]*class="[^"]*border/);
  });

  it("turns a team's task key into a mention when it is a task, and leaves it as text when not", () => {
    const html = render("It's MKT-1. MKT-404 is gone, and COVID-19 is not a task.");
    expect(mentions(html)).toEqual(["task"]);
    expect(html).toContain("MKT-404 is gone, and COVID-19 is not a task.");
  });

  it("turns inline code that is a path in the tree into a mention of its kind", () => {
    const html = render(
      "In `/Marketing/Tasks/MKT-1 Find 10 social media videos for marketing inspiration.md`, `/Marketing/Projects/Spring launch`, " +
        "`/Marketing/Projects/Spring launch/Social posts`, `/Marketing/campaigns/Launch plan.md` and `/Marketing/campaigns`.",
    );
    expect(mentions(html)).toEqual(["task", "project", "design", "file", "folder"]);
  });

  it("leaves a path that isn't in the tree as code", () => {
    const html = render("See `/Marketing/old/plan.md` and `npm test`.");
    expect(mentions(html)).toEqual([]);
    expect(html).toContain("/Marketing/old/plan.md</code>");
  });
});

describe("where a record opens from the chat (shell/open-item.ts)", () => {
  const hrefs = (html: string) => [...html.matchAll(/<a href="([^"]+)"[^>]*data-record-go=""/g)].map((match) => match[1]!.replace(/&amp;/g, "&"));
  const list = [U.task, U.design, U.file, U.folder, U.chat, U.project, U.routine].map((url, index) => `- [item ${index}](${url})`).join("\n");
  const hex = (id: string) => compactId(id);

  it("stays in Files for a chat in the Files tab: a task's page, a design's editor, files beside the chat, a chat beside the file; the rest take the chat along", () => {
    expect(hrefs(render(list, { from: "files" }))).toEqual([
      `/w/acme/files/mkt-1-find-10-social-media-videos-for-marketing-inspiration-${hex(IDS.taskFile)}?chat=chat-here`,
      `/w/acme/files/social-posts-${hex(IDS.socialPosts)}?chat=chat-here`,
      `/w/acme/files/launch-plan-${hex(IDS.launchPlan)}?chat=chat-here`,
      `/w/acme/files/campaigns-${hex(IDS.campaigns)}`,
      `/w/acme?chat=${CHAT.id}`,
      `/w/acme/files/spring-launch-${hex(IDS.springLaunch)}`,
      `/w/acme/routines/weekly-digest-${hex(IDS.routine)}?chat=chat-here`,
    ]);
  });

  it("links to each one's own page from Chats, with the chat beside it", () => {
    expect(hrefs(render(list, { from: "chats" }))).toEqual([
      "/w/acme/tasks/MKT-1/find-10-social-media-videos-for-marketing-inspiration?chat=chat-here",
      `/w/acme/design/social-posts-${hex(IDS.socialPosts)}?chat=chat-here`,
      `/w/acme/files/launch-plan-${hex(IDS.launchPlan)}?chat=chat-here`,
      `/w/acme/files/campaigns-${hex(IDS.campaigns)}?chat=chat-here`,
      `/w/acme/chats/q4-renewals-${hex(IDS.chat)}`,
      `/w/acme/projects/spring-launch-${hex(IDS.project)}?chat=chat-here`,
      `/w/acme/routines/weekly-digest-${hex(IDS.routine)}?chat=chat-here`,
    ]);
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

  it("a mention: a plain click opens the record here; ⌘, Ctrl and the middle button keep the browser's new tab", () => {
    const opened: string[] = [];
    const href = "/w/acme/tasks/MKT-1";
    const anchor = ItemMention({ href, icon: null, facts: taskFacts(TASK, NOW), onOpen: () => opened.push(href) }) as Anchor;
    expect(isValidElement(anchor) && anchor.type).toBe("a");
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
});

describe("what a mention's tooltip says", () => {
  it("leaves out the facts that aren't set", () => {
    expect(taskFacts({ id: "MKT-2", title: "Draft launch emails", status: "todo", assignee: null, due: null, priority: "none" }, NOW)).toEqual({
      kind: "task",
      prefix: "MKT-2",
      title: "Draft launch emails",
      meta: ["To do"],
    });
    expect(projectFacts({ ...PROJECT, progress: { done: 0, total: 0 } }, null).meta).toEqual(["No tasks"]);
    expect(chatFacts({ title: null, updatedAt: new Date(NOW.getTime() - 86_400_000).toISOString() }, NOW)).toEqual({ kind: "chat", title: "New chat", meta: [expect.stringMatching(/^Active Wed \d{1,2}:\d\d [AP]M$/)] });
    expect(routineFacts({ name: "Weekly digest", state: "paused", triggers: [] })).toEqual({ kind: "routine", title: "Weekly digest", meta: ["Paused", "No trigger"] });
  });

  it("gives a file its path and a design its artboards", () => {
    const tree = itemsTree();
    expect(nodeFacts(tree.nodes.get(IDS.launchPlan)!, tree)).toEqual({ kind: "file", title: "Launch plan.md", meta: ["/Marketing/campaigns/Launch plan.md"] });
    expect(nodeFacts(tree.nodes.get(IDS.campaigns)!, tree)).toEqual({ kind: "folder", title: "campaigns", meta: ["/Marketing/campaigns"] });
    expect(nodeFacts(tree.nodes.get(IDS.socialPosts)!, tree)).toEqual({ kind: "design", title: "Social posts", meta: ["3 artboards"] });
  });
});
