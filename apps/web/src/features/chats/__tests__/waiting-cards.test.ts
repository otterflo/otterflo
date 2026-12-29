import { createElement } from "react";
import { partsText } from "@otterflo/agent-registry/step-names";
import { describe, expect, it, vi } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node, sampleNodes } from "@/test/fixtures";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";
import { ASK_PERSON, ASK_TO_MERGE, START_CARD, START_CARD_PRIVATE } from "@/features/swarms/fixtures";
import { approvalQuery } from "@/features/inbox/approval-query";
import { parseApproval, parseRunEvent, type Approval, type RunEvent } from "../run-types";
import { applyRunEvents, emptyRunState } from "../run-state";
import { approvalNote, goesOut, ruleChanges } from "../approval-text";
import { approvalStepParts } from "../work-lines";
import { ALEX, markup, SAM, scene } from "./open-chat-fixtures";

/*
 * The cards that wait for somebody, as the chat draws them (server-side, no browser): whom each waits
 * for, what a yes does, and that a page beside the chat and the chat never both ask the same thing.
 */

const image = node({ id: "hero-a", parentId: "m", rootId: "m", name: "hero-a.png", mediaType: "image/png", path: "/Marketing/hero-a.png" });
const files = { tree: loadTree(emptyTree, fullTree()) };
const beside = { page: null as { kind: string; id: string } | null };
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => files.tree,
  useWorkspaceStorage: () => ({ tree: { getState: () => files.tree, subscribe: () => () => undefined } }),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
}));
vi.mock("../beside/about", async (original) => ({ ...(await original<typeof import("../beside/about")>()), usePageThing: () => beside.page }));

const { RunView } = await import("../run-view");

const raw = (change: Record<string, unknown>): Record<string, unknown> => ({
  id: "ap-1",
  runId: "run-1",
  tool: "shell",
  title: "Run a command",
  details: "It runs in the run's sandbox, which has a copy of the project's files.",
  input: { command: "pnpm test" },
  requestedFor: ALEX,
  createdAt: "2026-12-06T10:00:00.000Z",
  status: "pending",
  decision: null,
  message: null,
  decidedAt: null,
  expiresAt: null,
  ...change,
});
const card = (change: Record<string, unknown> = {}): Approval => parseApproval(raw(change))!;

const RULES = {
  tool: "change_plugin_rules",
  title: "Change 2 rules for what agents may do in “Acme Slack”?",
  details: "Post and reply: Ask first → Always allow\nDelete messages: Blocked → Ask first\nFor every agent and routine, for everyone who can use it.",
  input: { plugin: "acme-slack", changes: [] },
};
const PLAN = { tool: "propose_plan", title: "Approve the plan", details: "", input: {}, plan: { summary: "Move the pricing page.", steps: ["Read it", "Copy the prices"], details: null, mode: "auto", answer: null } };
const SECRET = { tool: "use_secret", title: "Use the secret STAGING_TOKEN", details: "Otterflo wants to use a secret.", input: { name: "STAGING_TOKEN" } };

const KINDS: Record<string, Approval> = {
  "a tool": card(),
  "a plan": card(PLAN),
  "a question": ASK_PERSON,
  "a merge": ASK_TO_MERGE,
  "a start of agents": START_CARD,
  "a secret": card(SECRET),
  "a change of rules": card(RULES),
  "a hidden card": card({ hidden: true, sources: ["Finance"] }),
};

/** One run that stopped at `approval`, as the chat draws it for `viewer`. `read`: the card as the API has it. */
function draw(approval: Approval, viewer = ALEX, denyingId: string | null = null, read?: Approval): string {
  const at = scene();
  if (read) at.client.setQueryData(approvalQuery(read.id).queryKey, read);
  const events = [
    ["run.started", { run: { id: "run-1", status: "running", chatId: "chat-1", startedBy: ALEX, agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" }, model: { provider: "anthropic", id: "x" }, usage: { inputTokens: 0, outputTokens: 0, costCents: null }, createdAt: "2026-12-06T10:00:00.000Z" } }],
    ["approval.requested", { approval }],
    ["run.status", { status: "waiting_approval" }],
  ] as const;
  const state = applyRunEvents(
    emptyRunState("run-1"),
    events.map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })).filter((event): event is RunEvent => event !== null),
  );
  return markup(
    at,
    createElement(RunView, {
      runId: "run-1",
      state,
      replies: [],
      fallbackAgent: null,
      workspaceId: at.workspaceId,
      viewerId: viewer.userId,
      live: true,
      denyingId,
      onDenyingChange: () => undefined,
      openPath: () => undefined,
    }),
  );
}

const count = (html: string, part: string | RegExp) => html.match(new RegExp(part, "g"))?.length ?? 0;
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const buttons = (html: string) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attributes, inner]) => ({ attributes: attributes!, text: words(inner!).trim() }));

describe("a card that sends something", () => {
  const send = card({ tool: "run_plugin_api", title: "Send 3 emails?", details: "", input: {}, plugin: EMAIL_CARD });
  const { inputs: _calls, ...without } = EMAIL_CARD;
  const older = { ...send, plugin: without as typeof EMAIL_CARD };
  const sends = (html: string) => buttons(html).find(({ text }) => /^Send/.test(text));

  it("reads what it would send where its event doesn't say all of it, and can then be answered", () => {
    expect(sends(draw(send))?.attributes).not.toContain('disabled=""');
    expect(sends(draw(older, ALEX, null, send))?.attributes).not.toContain('disabled=""');
    expect(words(draw(older, ALEX, null, send))).toBe(words(draw(send)));
  });

  it("can't be sent while nobody could read all of it", () => {
    // The API doesn't have it either.
    const html = draw(older, ALEX, null, older);
    expect(sends(html)?.attributes).toContain('disabled=""');
  });

  it("isn't there for the moment it takes to read it, rather than saying that something is missing", () => {
    expect(draw(older)).not.toContain("data-approval-card");
  });
});

describe("whom a card waits for", () => {
  it.each(Object.entries(KINDS))("%s is amber for the person it asks, once, and says so to nobody else", (_, approval) => {
    const mine = draw(approval);
    expect(count(mine, 'data-tone="amber"')).toBe(1);
    expect(mine).toContain("Waiting for you");
    expect(mine).toContain('data-waits-for-you=""');

    const theirs = draw(approval, SAM);
    expect(theirs).not.toContain('data-tone="amber"');
    expect(theirs).not.toContain("Waiting for you");
    expect(theirs).not.toContain("data-waits-for-you");
    expect(theirs).toContain("Waiting for Alex");
    expect(buttons(theirs).filter(({ text }) => /Allow|Deny|Approve|Cancel|Merge|Send|Change it|Leave it/.test(text))).toEqual([]);
    for (const html of [mine, theirs]) expect(html).not.toContain("text-warning");
  });

  it.each(Object.entries(KINDS).filter(([kind]) => kind !== "a hidden card"))("%s has one filled button, and it comes first", (_, approval) => {
    const answers = buttons(draw(approval).split("data-approval-card")[1]!).filter(({ text }) => /Allow|Deny|Approve|Change|Cancel|Merge|Not yet|Leave it|Send|Simple pricing|Pay for/.test(text));
    const filled = answers.map(({ attributes }) => /["\s]bg-primary[\s"]/.test(attributes));
    expect(filled[0]).toBe(true);
    expect(filled.filter(Boolean)).toHaveLength(1);
  });

  it("is gone from the answer once it is answered: what became of it stands with the steps", () => {
    const answered = card({ status: "allowed", decision: "allow_once", decidedAt: "2026-12-06T10:01:00.000Z" });
    const html = draw(answered);
    expect(html).not.toContain("data-approval-card");
    expect(html).not.toContain("data-waits-for-you");
    expect(html).not.toContain('data-tone="amber"');
    expect(words(html)).not.toContain("Run a command?");
    expect(partsText(approvalStepParts(answered, ALEX, SAM.userId))).toBe("Alex allowed once: run a command");
  });
});

describe("what a yes does", () => {
  it("stands under the question in the server's words, unless they only say the title again", () => {
    expect(approvalNote(card())).toBe("It runs in the run's sandbox, which has a copy of the project's files.");
    expect(approvalNote(card({ title: "Use Web fetch", tool: "webfetch", details: "Otterflo wants to use Use Web fetch." }))).toBeNull();
    expect(words(draw(card()))).toContain("It runs in the run's sandbox, which has a copy of the project's files.");
  });

  it("falls back to where it would act, for an older server", () => {
    expect(approvalNote(card({ details: "" }))).toBe("In its sandbox");
    expect(approvalNote(card({ details: "", tool: "write_file", input: { path: "/Marketing/launch/plan.md" } }))).toBe("Marketing / plan.md");
  });

  it("is said once where the card's own words say it: a start of agents", () => {
    const start = { ...START_CARD_PRIVATE, details: "This chat used /Finance and sam@acme.example, which some of Sales can't open. Everyone on Sales will see these 2 tasks and what the subagents do on them." };
    expect(count(words(draw(start)), "This chat used /Finance")).toBe(1);
  });
});

describe("a change of what agents may do", () => {
  it("reads as its rules, from what to what, then for whom", () => {
    expect(ruleChanges(RULES.details)).toEqual({
      rules: [
        { label: "Post and reply", from: "Ask first", to: "Always allow" },
        { label: "Delete messages", from: "Blocked", to: "Ask first" },
      ],
      rest: ["For every agent and routine, for everyone who can use it."],
    });
    // A plugin's own name can hold a colon or an arrow.
    expect(ruleChanges("CRM: notes → contacts: Ask first → Always allow").rules).toEqual([{ label: "CRM: notes → contacts", from: "Ask first", to: "Always allow" }]);
    const html = words(draw(card(RULES)));
    expect(html).toContain("Post and reply Ask first becomes Always allow");
    expect(html).toContain("For every agent and routine, for everyone who can use it.");
    expect(html).not.toContain("acme-slack");
  });

  it("is answered with Change it or Leave it, by keys inside the card only", () => {
    const html = draw(card(RULES));
    expect(buttons(html).map(({ text }) => text.replace(/[^A-Za-z ]+$/, "").trim())).toEqual(expect.arrayContaining(["Change it", "Leave it"]));
    expect(html).toContain('data-goes-out="true"');
    expect(goesOut(card(RULES))).toBe(true);
    expect(words(draw(card({ ...RULES, tool: "otterflo:change_plugin_rules" })))).toContain("Change it");
  });

  it("is Otterflo's own tool only: another server's or app's of that name shows its call", () => {
    for (const change of [{ tool: "crm:change_plugin_rules" }, { details: "It uses change_plugin_rules on crm, one of your Claude Code's MCP servers." }]) {
      const html = words(draw(card({ ...RULES, ...change })));
      expect(html).toContain("Allow once");
      expect(html).toContain("acme-slack");
      expect(html).not.toContain("becomes");
    }
  });
});

describe("a question", () => {
  const about = { kind: "node", id: "hero-a", name: "hero-a.png", nodeId: null, parts: [{ kind: "passage", label: "The headline", text: "Simple pricing" }] };
  const asked = { ...ASK_PERSON, input: { ...ASK_PERSON.input, images: [{ path: "/Marketing/hero-a.png", alt: "Headline A on the hero" }], about } };

  it("shows the place it is about and its pictures, which open", () => {
    files.tree = loadTree(emptyTree, fullTree([...sampleNodes(), image]));
    for (const viewer of [ALEX, SAM]) {
      const html = draw(asked, viewer);
      expect(html).toContain("hero-a.png · The headline");
      expect(html).toContain("Headline A on the hero");
    }
    files.tree = loadTree(emptyTree, fullTree());
  });

  it("leaves no trace of either for somebody it doesn't ask who can't open them", () => {
    const html = draw(asked, SAM);
    expect(html).not.toContain("hero-a");
    expect(html).not.toContain("The headline");
    expect(html).not.toContain("Headline A");
    expect(html).toBe(draw({ ...ASK_PERSON, input: { ...ASK_PERSON.input, images: [], about: undefined } }, SAM));
  });
});

describe("a card the page beside shows", () => {
  it("is small in the chat, and leads to it there", () => {
    beside.page = { kind: "approval", id: "ap-1" };
    const html = draw(card());
    expect(html).not.toContain("data-approval-card");
    expect(html).not.toContain("data-waits-for-you");
    expect(html).toContain('href="/w/acme/inbox?item=approval%3Aap-1"');
    expect(words(html)).toContain("Run a command?");
    expect(words(html)).toContain("Waiting for you");
    expect(buttons(html).filter(({ text }) => /Allow|Deny/.test(text))).toEqual([]);
    // The chat's own key for No still opens the field for why.
    expect(draw(card(), ALEX, "ap-1")).toContain("Tell Otterflo why");
    beside.page = { kind: "approval", id: "ap-2" };
    expect(draw(card())).toContain("data-approval-card");
    beside.page = null;
  });
});
