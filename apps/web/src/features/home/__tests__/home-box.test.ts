import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree } from "@/test/fixtures";
import { freshDevice, workspace } from "@/features/chats/__tests__/box-fixtures";
import { markup, type Scene } from "@/features/chats/__tests__/open-chat-fixtures";
import { draftsOf, NEW_CHAT_DRAFT } from "@/features/chats/drafts";
import { type GivenWords, HOME_DRAFT, HomeBox, type HomeBoxProps, takesGivenWords } from "../home-box";

/*
 * Home's message box as it is drawn (server-side, no browser): the chat's own, for a chat that
 * doesn't exist yet. What it sends is in features/chats/__tests__/box-requests.test.ts.
 */

const tree = loadTree(emptyTree, fullTree());
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => tree,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
}));

beforeEach(freshDevice);
afterEach(() => vi.unstubAllGlobals());

const drawn = (at: Scene, props: HomeBoxProps = {}) => markup(at, createElement(HomeBox, props));
const buttons = (html: string) => [...html.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map(([, name]) => name);
const field = (html: string) => /<textarea[^>]*>([^<]*)/.exec(html)!;

describe("Home's box", () => {
  it("is the chat's own: every pick a message goes with, on all folders", () => {
    const html = drawn(workspace());
    expect(html).toContain("max-w-[840px]");
    expect(html).toContain('data-slot="message-box"');
    expect(field(html)[0]).toContain('placeholder="What do you want to get done?"');
    expect(buttons(html)).toEqual(["Add files and more, runs on Otterflo cloud, ready", "Works in all folders", "Mode: Auto", "Model: Claude Sonnet 5.5, effort Medium", "Effort: Medium", "Send"]);
  });

  it("works in the folder of the page it is on, and says what the page says", () => {
    const html = drawn(workspace(), { focusId: "m", placeholder: "What should happen in Marketing?" });
    expect(buttons(html)).toContain("Works in Marketing");
    expect(field(html)[0]).toContain("What should happen in Marketing?");
  });

  it("keeps its words apart from the chat panel's, and each page's from the others'", () => {
    const at = workspace();
    const drafts = draftsOf(at.workspaceId);
    drafts.write(HOME_DRAFT, "Plan the spring sale");
    drafts.write(NEW_CHAT_DRAFT, "Something else");
    drafts.write("team:t1", "What is late?");
    expect(field(drawn(at))[1]).toBe("Plan the spring sale");
    expect(field(drawn(at, { draft: "team:t1" }))[1]).toBe("What is late?");
  });
});

describe("the words a page gives the box", () => {
  const at = (value: string, change: Partial<GivenWords> = {}): GivenWords => ({ drafts: draftsOf("w1"), draft: HOME_DRAFT, value, ...change });

  it("go into an empty box, and never over what was written there before", () => {
    expect(takesGivenWords(undefined, at("Plan the spring sale"))).toBe(true);
    expect(takesGivenWords(undefined, at(""))).toBe(false);
    draftsOf("w1").write(HOME_DRAFT, "My own words");
    expect(takesGivenWords(undefined, at("Plan the spring sale"))).toBe(false);
  });

  it("change with the page's choice, whatever is in the box", () => {
    draftsOf("w1").write(HOME_DRAFT, "My own words");
    expect(takesGivenWords(at("My own words"), at("Plan the spring sale"))).toBe(true);
    expect(takesGivenWords(at("My own words"), at("My own words"))).toBe(false);
    // The person's own words, on their way back from the page.
    expect(takesGivenWords(at("My own word"), at("My own words"))).toBe(false);
  });

  it("never follow the person into another workspace, or to another folder's page", () => {
    draftsOf("w1").write(HOME_DRAFT, "My own words");
    expect(takesGivenWords(at("My own words"), at("My own words", { drafts: draftsOf("w2") }))).toBe(false);
    expect(takesGivenWords(at("My own words"), at("My own words", { draft: "team:t1" }))).toBe(false);
    // Nor does the last letter, typed as they went.
    expect(takesGivenWords(at("My own word"), at("My own words", { drafts: draftsOf("w2") }))).toBe(false);
    expect(takesGivenWords(at("My own word"), at("My own words", { draft: "team:t1" }))).toBe(false);
    // From there on the page's next words count again.
    expect(takesGivenWords(at("", { drafts: draftsOf("w2") }), at("Plan the spring sale", { drafts: draftsOf("w2") }))).toBe(true);
  });
});
