import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/api/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { placesQuery, runOrderQuery } from "@/features/run-locations/api";
import { agentSettingsQuery } from "@/features/settings/api";
import { fullTree } from "@/test/fixtures";
import type { AboutHere, BoxAbout } from "../box-about";
import { draftsOf } from "../drafts";
import { emptyRunState, type RunState } from "../run-state";
import type { Approval } from "../run-types";
import { sendTip } from "../steer-send";
import type { ChatComposer, ChatComposerOptions } from "../use-chat-composer";
import { runsStore } from "../use-runs";
import { ALEX_SERVER, boxIn, BUILD_BOX, freshDevice, GPT, HOME, LAUNCH, MARKETING, people, pickRow, refuse, remember, server, SONNET, words, workspace } from "./box-fixtures";
import { ALEX, chat, loaded, message, SAM, working, type Scene } from "./open-chat-fixtures";

/*
 * What goes out for what the message box shows: every pick, on Home, in a new chat, in a chat and
 * beside a page; what the message is about and who answers it, with a server that takes those and
 * with an older one, which refuses a field it doesn't know. Each message is written in the box and
 * sent with its Send.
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
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const aboutHere = (about: BoxAbout): AboutHere => ({ about, clear: () => undefined });
const TASK = aboutHere({ kind: "task", id: "task-1", label: "Draft the launch email" });
const FILE = aboutHere({ kind: "node", id: "brief", label: "brief.md" });

/** Where a message is written. */
interface Standing {
  chatId: string | null;
  options: Partial<ChatComposerOptions>;
}
const STANDINGS: Record<string, Standing> = {
  "on Home": { chatId: null, options: HOME },
  "in a new chat": { chatId: null, options: {} },
  "in a chat": { chatId: "chat-1", options: {} },
  "in a chat beside a page": { chatId: "chat-1", options: { about: TASK } },
};

/** Writes in the box and presses Send; the message as the API got it, with the route it took. */
async function sent(at: Scene, { chatId, options }: Standing, asked: unknown[][], text = "Draft the launch email") {
  draftsOf(at.workspaceId).write(boxIn(at, chatId, options).box.composer.draftKey, text);
  const { box } = boxIn(at, chatId, options);
  box.composer.onSend();
  await vi.waitFor(() => expect(asked.some(([route]) => String(route).endsWith("/messages"))).toBe(true));
  await vi.waitFor(() => expect(draftsOf(at.workspaceId).get(box.composer.draftKey).sending).toBeNull());
  const [route, body] = asked.find(([each]) => String(each).endsWith("/messages"))!;
  return { route, body: body as Record<string, unknown>, box };
}

/** What the box shows of the picks. */
const shown = ({ composer }: ChatComposer) => ({
  model: composer.picker.label.text,
  effort: composer.effort?.value ?? null,
  mode: composer.mode?.value,
  place: composer.where?.places?.value,
  myFiles: composer.myFiles?.on,
  folder: composer.focus?.value?.name ?? null,
});
const DEFAULTS = { model: "Claude Sonnet 5.5 · Medium", effort: "medium", mode: "auto", place: "cloud", myFiles: false, folder: null };

const PICKS: Record<string, { pick: (box: ChatComposer) => void; shows: Partial<Record<keyof typeof DEFAULTS, unknown>>; agent: Record<string, unknown> }> = {
  "nothing picked": { pick: () => undefined, shows: {}, agent: { id: "otterflo", model: SONNET } },
  "another agent": { pick: (box) => pickRow(box, "codex"), shows: { model: "Codex", effort: null }, agent: { id: "codex" } },
  "another model": { pick: (box) => pickRow(box, "otterflo|openai/gpt-6.2-sol"), shows: { model: "GPT-6.2 Sol · Medium" }, agent: { id: "otterflo", model: GPT } },
  "an effort": { pick: ({ composer }) => composer.effort!.onChange("high"), shows: { model: "Claude Sonnet 5.5 · High", effort: "high" }, agent: { id: "otterflo", model: SONNET, effort: "high" } },
  Ask: { pick: ({ composer }) => composer.mode!.onChange("ask"), shows: { mode: "ask" }, agent: { id: "otterflo", model: SONNET, permissionMode: "ask" } },
  "Plan first": { pick: ({ composer }) => composer.mode!.onChange("plan_first"), shows: { mode: "plan_first" }, agent: { id: "otterflo", model: SONNET, planFirst: true } },
  "a place": { pick: ({ composer }) => composer.where!.places!.onChange(BUILD_BOX), shows: { place: BUILD_BOX }, agent: { id: "otterflo", model: SONNET, where: BUILD_BOX } },
  "Private files": { pick: ({ composer }) => composer.myFiles!.onChange(true), shows: { myFiles: true }, agent: { id: "otterflo", model: SONNET, myFiles: true } },
};

describe("what the box shows is what goes out", () => {
  for (const [where, standing] of Object.entries(STANDINGS)) {
    describe(where, () => {
      for (const [what, { pick, shows, agent }] of Object.entries(PICKS)) {
        it(what, async () => {
          const at = workspace({ messageFields: ["about", "answer"] });
          if (standing.chatId) loaded(at, { ...chat(at, { agentId: "otterflo" }), focus: null } as never, []);
          const asked = server(at);
          pick(boxIn(at, standing.chatId, standing.options).box);
          expect(shown(boxIn(at, standing.chatId, standing.options).box)).toEqual({ ...DEFAULTS, ...shows });
          const { route, body } = await sent(at, standing, asked);
          expect(route).toBe(`POST /v1/chats/${standing.chatId ?? "chat-new"}/messages`);
          expect(body).toEqual({
            content: "Draft the launch email",
            attachments: [],
            ...(standing.options.about ? { about: { kind: "task", id: "task-1" } } : {}),
            agent,
          });
        });
      }

      it("a folder", async () => {
        const at = workspace();
        if (standing.chatId) loaded(at, { ...chat(at, { agentId: "otterflo" }), focus: null } as never, []);
        const asked = server(at, { "PATCH /v1/chats/chat-1": (body) => ({ ...chat(at), focus: (body as { focusId: string }).focusId === LAUNCH.id ? LAUNCH : null }) });
        boxIn(at, standing.chatId, standing.options).box.composer.focus!.onChange(LAUNCH);
        if (standing.chatId) {
          // A chat keeps its folder itself, from the moment it is picked.
          await vi.waitFor(() => expect(shown(boxIn(at, standing.chatId, standing.options).box).folder).toBe("Launch"));
          expect(asked).toEqual([["PATCH /v1/chats/chat-1", { focusId: "m-launch" }]]);
          return;
        }
        expect(shown(boxIn(at, null, standing.options).box).folder).toBe("Launch");
        await sent(at, standing, asked);
        expect(asked[0]).toEqual(["POST /v1/workspaces/:id/chats", { title: "Draft the launch email", focusId: "m-launch" }]);
      });
    });
  }

  it("on the person's own machine nothing goes along that its plan decides, and the box doesn't show it", async () => {
    const at = workspace();
    const asked = server(at);
    const { composer } = boxIn(at, null, HOME).box;
    composer.effort!.onChange("max");
    composer.mode!.onChange("plan_first");
    composer.where!.places!.onChange(ALEX_SERVER);
    const { box } = boxIn(at, null, HOME);
    expect(box.composer).toMatchObject({ effort: null, picker: { effort: null } });
    expect(box.composer.mode!.blocked("plan_first")).toBeTruthy();
    const { body } = await sent(at, STANDINGS["on Home"]!, asked);
    expect(body.agent).toEqual({ id: "otterflo", where: ALEX_SERVER });
  });

  it("waits for the places the agent can run on: the one picked before is where the message goes", async () => {
    const at = workspace();
    remember(at, { place: BUILD_BOX });
    const { queryKey } = placesQuery(at.workspaceId, "otterflo");
    const places = at.client.getQueryData(queryKey)!;
    at.client.removeQueries({ queryKey });
    expect(boxIn(at, null, HOME).box.ready).toBe(false);
    at.client.setQueryData(queryKey, places);
    expect(boxIn(at, null, HOME).box.ready).toBe(true);
    const asked = server(at);
    expect((await sent(at, STANDINGS["on Home"]!, asked)).body.agent).toEqual({ id: "otterflo", model: SONNET, where: BUILD_BOX });

    // The person's order of places decides when none is picked: it is waited for too.
    at.client.removeQueries({ queryKey: runOrderQuery(at.workspaceId).queryKey });
    expect(boxIn(at, null, HOME).box.ready).toBe(false);
    // A server from before run locations has neither, and that is an answer.
    await at.client.fetchQuery({ ...runOrderQuery(at.workspaceId), queryFn: refuse(404, "not_found", "Not found."), retry: false }).catch(() => undefined);
    expect(boxIn(at, null, HOME).box.ready).toBe(true);
  });

  it("each chat keeps its own, however quickly the person goes from one to the next", async () => {
    const at = workspace();
    for (const id of ["chat-1", "chat-2"]) loaded(at, chat(at, { id, agentId: "otterflo" }), []);
    const asked = server(at);
    const { composer } = boxIn(at, "chat-1").box;
    composer.mode!.onChange("ask");
    composer.effort!.onChange("max");
    composer.myFiles!.onChange(true);
    pickRow(boxIn(at, "chat-1").box, "codex");
    expect(shown(boxIn(at, "chat-2").box)).toEqual(DEFAULTS);
    expect(shown(boxIn(at, null).box)).toEqual(DEFAULTS);
    const { body } = await sent(at, { chatId: "chat-2", options: {} }, asked);
    expect(body.agent).toEqual({ id: "otterflo", model: SONNET });
    // And the first one still has them.
    expect(shown(boxIn(at, "chat-1").box)).toEqual({ ...DEFAULTS, model: "Codex", effort: null, mode: "ask", myFiles: true });
  });

  it("the picks for a new chat go with it, and the next one starts from the defaults, but for the agent, its model and the place", async () => {
    const at = workspace();
    const asked = server(at);
    const { composer } = boxIn(at, null, HOME).box;
    composer.mode!.onChange("ask");
    composer.effort!.onChange("max");
    composer.myFiles!.onChange(true);
    composer.focus!.onChange(MARKETING);
    composer.where!.places!.onChange(BUILD_BOX);
    pickRow(boxIn(at, null, HOME).box, "otterflo|openai/gpt-6.2-sol");
    const { body } = await sent(at, STANDINGS["on Home"]!, asked);
    expect(body.agent).toEqual({ id: "otterflo", model: GPT, where: BUILD_BOX, myFiles: true, effort: "max", permissionMode: "ask" });
    expect(shown(boxIn(at, null, HOME).box)).toEqual({ ...DEFAULTS, model: "GPT-6.2 Sol · Medium", place: BUILD_BOX });
    // The chat goes on the way it began.
    loaded(at, chat(at, { id: "chat-new", agentId: "otterflo" }), []);
    expect(shown(boxIn(at, "chat-new").box)).toEqual({ model: "GPT-6.2 Sol · Max", effort: "max", mode: "ask", place: BUILD_BOX, myFiles: true, folder: null });
  });
});

describe("the folder a new chat works in", () => {
  it("is the page's until the person picks another, All folders included", async () => {
    const at = workspace();
    const asked = server(at);
    const inTeam = { chatId: null, options: { ...HOME, focusId: MARKETING.id } };
    expect(shown(boxIn(at, null, inTeam.options).box).folder).toBe("Marketing");
    await sent(at, inTeam, asked);
    expect(asked[0]![1]).toEqual({ title: "Draft the launch email", focusId: "m" });
    boxIn(at, null, inTeam.options).box.composer.focus!.onChange(null);
    expect(shown(boxIn(at, null, inTeam.options).box).folder).toBeNull();
    asked.length = 0;
    await sent(at, inTeam, asked);
    expect(asked[0]![1]).toEqual({ title: "Draft the launch email" });
  });

  it("isn't one that was deleted since it was picked: the box says All folders, and that goes out", async () => {
    const at = workspace();
    const asked = server(at);
    boxIn(at, null, HOME).box.composer.focus!.onChange({ kind: "project", id: "gone", name: "Old launch", path: "/Marketing/Old launch", teamId: null });
    expect(shown(boxIn(at, null, HOME).box).folder).toBeNull();
    await sent(at, STANDINGS["on Home"]!, asked);
    expect(asked[0]![1]).toEqual({ title: "Draft the launch email" });
  });

  it("goes by the name it has now", () => {
    const at = workspace();
    boxIn(at, null, HOME).box.composer.focus!.onChange({ ...LAUNCH, name: "Launch 2025" });
    expect(shown(boxIn(at, null, HOME).box).folder).toBe("Launch");
  });

  it("is always there, also for someone with no chats yet; a server from before chat folders has none", () => {
    const at = workspace();
    expect(boxIn(at, null, HOME).box.composer.focus).toMatchObject({ value: null, canChange: true });
    at.client.setQueryData(["workspaces", at.workspaceId, "chats"], [chat(at)]);
    expect(boxIn(at, null, HOME).box.composer.focus).toBeNull();
  });

  it("only the person who started a chat changes it", () => {
    const at = workspace();
    loaded(at, { ...chat(at, { createdBy: SAM.userId, access: "reply", memberCount: 1 }), focus: MARKETING } as never, []);
    expect(boxIn(at, "chat-1").box.composer.focus).toMatchObject({ value: { name: "Marketing" }, canChange: false });
  });
});

describe("what the message is about", () => {
  const LAYERS = aboutHere({
    kind: "node",
    id: "brief",
    label: "2 layers in Invite screen",
    icon: "x",
    placeholder: "Ask for a change to both",
    parts: [
      { kind: "layer", id: "l1", label: "Title", in: { id: "a1", label: "Invite screen" }, version: 4 },
      { kind: "layer", id: "l2", label: "Button" },
    ],
  });

  it("goes along where the server takes it, its file not attached a second time", async () => {
    const at = workspace({ messageFields: ["about"] });
    loaded(at, chat(at), []);
    const asked = server(at);
    // The person added the very file on the page too.
    draftsOf(at.workspaceId).addFiles("chat-1", [{ id: "brief" }, { id: "plan" }]);
    const { body, box } = await sent(at, { chatId: "chat-1", options: { about: LAYERS } }, asked);
    expect(body).toEqual({
      content: "Draft the launch email",
      attachments: [{ nodeId: "plan" }],
      about: {
        kind: "node",
        id: "brief",
        parts: [
          { kind: "layer", id: "l1", label: "Title", in: { id: "a1", label: "Invite screen" }, version: 4 },
          { kind: "layer", id: "l2", label: "Button" },
        ],
      },
      agent: { id: "otterflo", model: SONNET },
    });
    expect(box.composer).toMatchObject({ placeholder: "Ask for a change to both", about: { about: { label: "2 layers in Invite screen" } } });
  });

  it("is its file, attached, with an older server, and nothing for what isn't a file", async () => {
    const at = workspace();
    loaded(at, chat(at), []);
    const asked = server(at);
    draftsOf(at.workspaceId).addFiles("chat-1", [{ id: "brief" }, { id: "plan" }]);
    expect((await sent(at, { chatId: "chat-1", options: { about: LAYERS } }, asked)).body).toEqual({
      content: "Draft the launch email",
      attachments: [{ nodeId: "brief" }, { nodeId: "plan" }],
      agent: { id: "otterflo", model: SONNET },
    });
    asked.length = 0;
    const { body, box } = await sent(at, { chatId: "chat-1", options: { about: TASK } }, asked);
    expect(body).toEqual({
      content: "Draft the launch email",
      attachments: [],
      agent: { id: "otterflo", model: SONNET },
    });
    // The box shows a file there, and no task: the agent wouldn't hear of it.
    expect(box.composer).toMatchObject({ about: { about: null }, placeholder: "Ask for a change" });
    expect(boxIn(at, "chat-1", { about: LAYERS }).box.composer.about?.about?.label).toBe("2 layers in Invite screen");
  });

  it("is shown while what the server takes isn't known yet, and doesn't come late", () => {
    const at = workspace({ messageFields: ["about"] });
    loaded(at, chat(at), []);
    const shows = () => boxIn(at, "chat-1", { about: TASK }).box.composer.about?.about?.label;
    expect(shows()).toBe("Draft the launch email");
    at.client.removeQueries({ queryKey: agentSettingsQuery(at.workspaceId).queryKey });
    expect(shows()).toBe("Draft the launch email");
  });

  it("goes with a new chat's first message too, and into a run at work", async () => {
    const at = workspace({ messageFields: ["about"] });
    const asked = server(at);
    expect((await sent(at, { chatId: null, options: { about: FILE } }, asked)).body).toMatchObject({ about: { kind: "node", id: "brief" }, attachments: [] });
    loaded(at, chat(at), [message({ id: "m1", runId: "run-1" })]);
    working(at, "run-1");
    asked.length = 0;
    const steered = await sent(at, { chatId: "chat-1", options: { about: FILE } }, asked);
    expect(steered.route).toBe("POST /v1/runs/run-1/messages");
    expect(steered.body).toMatchObject({ about: { kind: "node", id: "brief" }, delivery: "steer" });
  });
});

describe("a message in a chat with other people", () => {
  /** Alex's chat that Sam writes in too. */
  function shared(at: Scene, change: Parameters<typeof people> = [SAM], messages: Message[] = []) {
    loaded(at, chat(at, { agentId: "otterflo", memberCount: 1 }), messages);
    at.client.setQueryData(["chats", "chat-1", "members"], people(...change));
  }
  const IN_IT: Standing = { chatId: "chat-1", options: {} };

  it("is for the people unless it names an agent, and the box says so", async () => {
    const at = workspace({ messageFields: ["about", "answer"] });
    shared(at);
    const asked = server(at);
    const { composer } = boxIn(at, "chat-1").box;
    expect(composer).toMatchObject({ placeholder: "Write to everyone here, or @Otterflo to ask", audience: { people: true, agent: "Otterflo" } });
    expect(composer.mentionable?.map(({ kind, name }) => `${kind} ${name}`)).toEqual(["person Sam Taylor", "agent Otterflo", "agent Codex"]);
    expect((await sent(at, IN_IT, asked, "Lunch at noon?")).body).toEqual({ content: "Lunch at noon?", attachments: [], answer: false });
  });

  it("goes to the agent it names, whichever answers here otherwise", async () => {
    const at = workspace({ messageFields: ["about", "answer"] });
    shared(at);
    const asked = server(at);
    draftsOf(at.workspaceId).write("chat-1", "@codex can you fix it?");
    expect(boxIn(at, "chat-1").box.composer).toMatchObject({ audience: { people: false, agent: "Codex" }, picker: { picked: "codex" } });
    expect((await sent(at, IN_IT, asked, "@codex can you fix it?")).body).toEqual({ content: "@codex can you fix it?", attachments: [], agent: { id: "codex" } });
    asked.length = 0;
    expect((await sent(at, IN_IT, asked, "Hi @Otterflo, check the plan")).body.agent).toEqual({ id: "otterflo", model: SONNET });
  });

  it("is for the person it names, also one whose name begins like an agent's", async () => {
    const at = workspace({ messageFields: ["answer"] });
    shared(at, [{ userId: "u-codex", name: "Codex Moore" }]);
    const asked = server(at);
    draftsOf(at.workspaceId).write("chat-1", "@Codex Moore lunch at noon?");
    expect(boxIn(at, "chat-1").box.composer).toMatchObject({ audience: { people: true, agent: "Otterflo" }, picker: { picked: "otterflo|anthropic/claude-sonnet-5-5" } });
    expect((await sent(at, IN_IT, asked, "@Codex Moore lunch at noon?")).body).toMatchObject({ answer: false });
    asked.length = 0;
    expect((await sent(at, IN_IT, asked, "@Codex Moore says @Codex knows")).body).toMatchObject({ agent: { id: "codex" } });
  });

  it("goes to the agent it names in a language without spaces, too", async () => {
    const at = workspace({ messageFields: ["answer"] });
    shared(at);
    const asked = server(at);
    expect((await sent(at, IN_IT, asked, "你好，@Codex看一下")).body).toMatchObject({ agent: { id: "codex" } });
  });

  it("isn't for an agent because of an address in it", async () => {
    const at = workspace({ messageFields: ["answer"] });
    shared(at);
    const asked = server(at);
    expect((await sent(at, IN_IT, asked, "Write to hi@otterflo.example")).body).toMatchObject({ answer: false });
  });

  it("goes to the agent about a card, and while a question of its own waits for this person", async () => {
    const at = workspace({ messageFields: ["about", "answer"] });
    shared(at, [SAM], [message({ id: "m1", runId: "run-1" })]);
    const asked = server(at);
    const card = aboutHere({ kind: "approval", id: "approval-1", label: "Send the launch email" });
    expect(boxIn(at, "chat-1", { about: card }).box.composer).toMatchObject({ placeholder: "Reply to Otterflo", audience: { people: false, agent: "Otterflo" } });
    expect((await sent(at, { chatId: "chat-1", options: { about: card } }, asked, "Later")).body).toMatchObject({ about: { kind: "approval", id: "approval-1" }, agent: { id: "otterflo" } });

    const question = { id: "ap-1", tool: "ask_person", input: { question: "Which date?" }, requestedFor: { userId: ALEX.userId, name: ALEX.name }, status: "pending" } as unknown as Approval;
    vi.spyOn(runsStore(at.workspaceId, at.client), "getRun").mockReturnValue({
      ...emptyRunState("run-1"),
      blocks: [{ kind: "approval", approvalId: "ap-1" } as RunState["blocks"][number]],
      approvals: { "ap-1": question },
    });
    const { composer } = boxIn(at, "chat-1").box;
    expect(composer).toMatchObject({ placeholder: "Reply to Otterflo", audience: { people: false } });
    asked.length = 0;
    expect((await sent(at, IN_IT, asked, "January 6")).body.agent).toMatchObject({ id: "otterflo" });
  });

  it("always goes to the agent in a chat of one's own, where the others only read, and with an older server", async () => {
    const alone = workspace({ messageFields: ["about", "answer"] });
    loaded(alone, chat(alone, { agentId: "otterflo" }), []);
    let asked = server(alone);
    expect(boxIn(alone, "chat-1").box.composer).toMatchObject({ audience: null, mentionable: [], placeholder: "Ask for a change" });
    expect((await sent(alone, IN_IT, asked, "Lunch at noon?")).body).toMatchObject({ agent: { id: "otterflo" } });

    const readers = workspace({ messageFields: ["about", "answer"] });
    shared(readers, [{ ...SAM, access: "view" }]);
    asked = server(readers);
    expect(boxIn(readers, "chat-1").box.composer.audience).toBeNull();
    expect((await sent(readers, IN_IT, asked, "Lunch at noon?")).body).toMatchObject({ agent: { id: "otterflo" } });

    const older = workspace();
    shared(older);
    asked = server(older);
    expect(boxIn(older, "chat-1").box.composer).toMatchObject({ placeholder: "Ask for a change", audience: { people: false } });
    expect((await sent(older, IN_IT, asked, "Lunch at noon?")).body).toEqual({ content: "Lunch at noon?", attachments: [], agent: { id: "otterflo", model: SONNET } });
  });

  it("waits for its people to load before it says who gets it; when they can't, the agent answers", async () => {
    const at = workspace({ messageFields: ["answer"] });
    loaded(at, chat(at, { agentId: "otterflo", memberCount: 1 }), []);
    let asked = server(at, { "GET /v1/chats/chat-1/members": () => people(SAM) });
    expect((await sent(at, IN_IT, asked, "Lunch at noon?")).body).toMatchObject({ answer: false });
    // One that names an agent goes to that one, also when it is quicker than they are.
    const quick = workspace({ messageFields: ["answer"] });
    loaded(quick, chat(quick, { agentId: "otterflo", memberCount: 1 }), []);
    asked = server(quick, { "GET /v1/chats/chat-1/members": () => people(SAM) });
    expect((await sent(quick, IN_IT, asked, "@Codex can you fix it?")).body).toMatchObject({ agent: { id: "codex" } });

    const broken = workspace({ messageFields: ["answer"] });
    loaded(broken, chat(broken, { agentId: "otterflo", memberCount: 1 }), []);
    asked = server(broken, {
      "GET /v1/chats/chat-1/members": () => {
        throw new Error("No answer");
      },
    });
    expect((await sent(broken, IN_IT, asked, "Lunch at noon?")).body).toMatchObject({ agent: { id: "otterflo" } });
  });

  it("says on Send who gets it and when: the agent at work while one works for this person, whichever the words name", async () => {
    /** The chat Alex shares with Sam, with a run at work for one of them, and what Send says over the words. */
    const there = (worksFor?: Parameters<typeof working>[2]) => {
      const at = workspace({ messageFields: ["about", "answer"] });
      loaded(at, chat(at, { agentId: "otterflo", memberCount: 1 }), [message({ id: "m1", runId: "run-1" })]);
      at.client.setQueryData(["chats", "chat-1", "members"], people(SAM));
      if (worksFor) working(at, "run-1", worksFor);
      const says = (text: string) => {
        draftsOf(at.workspaceId).write("chat-1", text);
        return sendTip({ audience: null, ...boxIn(at, "chat-1").box.composer });
      };
      return { at, says };
    };
    const quiet = there();
    expect(quiet.says("Lunch at noon?")).toBe("Send to everyone here");
    expect(quiet.says("@Codex, are the numbers right?")).toBe("Send to everyone here. Codex answers");
    const mine = there(ALEX);
    expect(mine.says("Lunch at noon?")).toBe("Send to everyone here");
    expect(mine.says("@Codex, are the numbers right?")).toBe("Send now: Otterflo reads it after its current step");
    const asked = server(mine.at, { "POST /v1/runs/run-1/messages": () => message({ id: "m2", runId: "run-1" }) });
    expect((await sent(mine.at, IN_IT, asked, "@Codex, are the numbers right?")).route).toBe("POST /v1/runs/run-1/messages");
    // Sam's run takes nothing from Alex: the message waits for its end, and the agent it names answers then.
    expect(there(SAM).says("@Codex, are the numbers right?")).toBe("Send: it waits for this run to end, then starts the next run, for you");
  });

  it("goes to the chat while someone's agent works there, not into its run", async () => {
    const at = workspace({ messageFields: ["answer"] });
    shared(at, [SAM], [message({ id: "m1", runId: "run-1" })]);
    working(at, "run-1");
    const asked = server(at);
    expect((await sent(at, IN_IT, asked, "Lunch at noon?")).route).toBe("POST /v1/chats/chat-1/messages");
  });
});

describe("a small box at a thing on the page", () => {
  it("asks the agent about it through the chat's own box, whoever else writes there, and answers which chat it went to", async () => {
    const at = workspace({ messageFields: ["about", "answer"] });
    loaded(at, chat(at, { agentId: "otterflo", memberCount: 1 }), []);
    at.client.setQueryData(["chats", "chat-1", "members"], people(SAM));
    const asked = server(at);
    const { box } = boxIn(at, "chat-1");
    draftsOf(at.workspaceId).write("chat-1", "Half a sentence");
    expect(await box.send(words("Make it shorter", { about: TASK.about, forAgent: true }))).toEqual({ chatId: "chat-1" });
    expect(asked.at(-1)).toEqual([
      "POST /v1/chats/chat-1/messages",
      { content: "Make it shorter", attachments: [], about: { kind: "task", id: "task-1" }, agent: { id: "otterflo", model: SONNET } },
    ]);
    // What is being written in the box stays there.
    expect(draftsOf(at.workspaceId).get("chat-1").text).toBe("Half a sentence");
  });

  it("asks the agent it names itself, not the one half a message in the chat's box names", async () => {
    const at = workspace({ messageFields: ["about", "answer"] });
    loaded(at, chat(at, { agentId: "otterflo", memberCount: 1 }), []);
    at.client.setQueryData(["chats", "chat-1", "members"], people(SAM));
    const asked = server(at);
    draftsOf(at.workspaceId).write("chat-1", "@Codex half a sentence");
    const { box } = boxIn(at, "chat-1");
    expect(box.composer.picker.label.text).toBe("Codex");
    await box.send(words("Make it shorter", { about: TASK.about, forAgent: true }));
    expect(asked.at(-1)![1]).toMatchObject({ content: "Make it shorter", agent: { id: "otterflo", model: SONNET } });

    draftsOf(at.workspaceId).write("chat-1", "Half a sentence");
    await boxIn(at, "chat-1").box.send(words("@Codex make it shorter", { about: TASK.about, forAgent: true }));
    expect(asked.at(-1)![1]).toMatchObject({ content: "@Codex make it shorter", agent: { id: "codex" } });
    expect((asked.at(-1)![1] as { agent: object }).agent).not.toHaveProperty("model");
  });

  it("asks an agent it names at a place that agent can run on", async () => {
    const at = workspace({ messageFields: ["about", "answer"] });
    loaded(at, chat(at, { agentId: "otterflo", memberCount: 1 }), []);
    at.client.setQueryData(["chats", "chat-1", "members"], people(SAM));
    // The build box runs Otterflo's agent and not Codex.
    at.client.removeQueries({ queryKey: placesQuery(at.workspaceId, "codex").queryKey });
    remember(at, { place: BUILD_BOX });
    const places = at.client.getQueryData(placesQuery(at.workspaceId, "otterflo").queryKey)!;
    const asked = server(at, { "GET /v1/workspaces/:id/places?agent=codex": () => places.map((each) => (each.where === BUILD_BOX ? { ...each, state: "unavailable" } : each)) });
    const { box } = boxIn(at, "chat-1");
    await box.send(words("Make it shorter", { forAgent: true }));
    expect(asked.at(-1)![1]).toMatchObject({ agent: { id: "otterflo", where: BUILD_BOX } });
    await box.send(words("@Codex make it shorter", { forAgent: true }));
    expect(asked.at(-1)![1]).toEqual({ content: "@Codex make it shorter", attachments: [], agent: { id: "codex" } });
  });

  it("makes the chat where there is none, in the folder it stands in", async () => {
    const at = workspace();
    const asked = server(at);
    expect(await boxIn(at, null).box.send(words("Plan the launch", { focusId: LAUNCH.id }))).toEqual({ chatId: "chat-new" });
    expect(asked[0]).toEqual(["POST /v1/workspaces/:id/chats", { title: "Plan the launch", focusId: "m-launch" }]);
  });
});
