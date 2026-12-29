import { afterEach, describe, expect, it } from "vitest";
import { pageInk } from "../../page-ink";
import { AGENT_COLOR, personColor, PERSON_COLORS, withAlpha } from "../colors";
import { FakeFiles, FakeLiveServer, type FakeIdentity } from "../fake-server";
import { LiveClient } from "../live-client";
import { groupPeople, peopleOnNode, PresenceStore } from "../presence";
import { parsePerson, parseServerMessage, type Person } from "../protocol";

const PRICING = "8c2e5a3c-1f2b-4c3d-9e8f-0a1b2c3d4e5f";
const PRIVATE = "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091";

const person = (patch: Partial<Person>): Person => ({
  session: "s_1",
  userId: "u_sam",
  name: "Sam Taylor",
  app: "web",
  device: null,
  state: "active",
  color: 0,
  view: { activity: "files" },
  since: "2026-12-06T21:30:00Z",
  ...patch,
});

describe("presence", () => {
  it("never puts anyone on a file the server didn't name", () => {
    const cut = parsePerson({ session: "s_2", userId: "u_dana", name: "Dana Brooks", app: "web", state: "active", color: 1, view: { activity: "files" }, since: "" })!;
    expect(cut.view).toEqual({ activity: "files" });
    const people = groupPeople([cut, person({ view: { activity: "files", node: PRICING, title: "Pricing.md" } })], null);
    expect(peopleOnNode(people, PRICING).map((each) => each.userId)).toEqual(["u_sam"]);
    expect(people.find((each) => each.userId === "u_dana")!.nodes).toEqual([]);
    // A title never comes without its node.
    expect(parsePerson({ ...cut, view: { activity: "files", title: "Secret.md" } })!.view).toEqual({ activity: "files" });
  });

  it("groups a person's tabs, with their liveliest state and every file they have open", () => {
    const people = groupPeople(
      [
        person({ session: "s_1", state: "away", view: { activity: "files", node: PRICING }, since: "2026-12-06T21:00:00Z" }),
        person({ session: "s_2", state: "idle", view: { activity: "design", node: PRIVATE }, since: "2026-12-06T21:10:00Z" }),
        person({ session: "s_3", userId: "u_alex", name: "Alex Morgan", color: 2 }),
      ],
      "u_alex",
    );
    const sam = people.find((each) => each.userId === "u_sam")!;
    expect(sam.state).toBe("idle");
    expect(sam.sessions).toHaveLength(2);
    expect(sam.nodes).toEqual([PRIVATE, PRICING]);
    expect(people.find((each) => each.userId === "u_alex")!.isMe).toBe(true);
  });

  it("applies welcome, then upserts and removals", () => {
    const store = new PresenceStore("u_alex");
    store.apply({ t: "welcome", session: "s_me", people: [person({ session: "s_me", userId: "u_alex", name: "Alex Morgan" }), person({})], limits: {} as never });
    expect(store.getSnapshot().people).toHaveLength(2);
    store.apply({ t: "people", upsert: [person({ session: "s_9", userId: "u_dana", name: "Dana Brooks" })], remove: ["s_1"] });
    expect(store.getSnapshot().people.map((each) => each.userId).sort()).toEqual(["u_alex", "u_dana"]);
    store.clear();
    expect(store.getSnapshot().people).toEqual([]);
  });

  it("maps the server's color index to the palette, in order, and never to the agents' color", () => {
    expect(PERSON_COLORS.map((each) => each.hex)).toEqual(["#6F4E37", "#0F766E", "#86198F", "#3F6212", "#075985", "#9D174D", "#1E3A8A", "#0E7490"]);
    expect(personColor(0)).toBe("#6F4E37");
    expect(personColor(7)).toBe("#0E7490");
    expect(personColor(9)).toBe("#0F766E");
    // Agents follow the main color, in light and in dark.
    expect(AGENT_COLOR).toBe("var(--agent)");
  });

  it("keeps every person's color readable: under white text, and as a line or a word on dark's own surfaces", () => {
    const rgb = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
    const luminance = (parts: number[]) => {
      const [r, g, b] = parts.map((value) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: number[], b: number[]) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
    const mix = (a: number[], b: number[], share: number) => a.map((value, at) => value * share + b[at]! * (1 - share));
    for (const { hex } of PERSON_COLORS) {
      expect(contrast(rgb(hex), rgb("#ffffff"))).toBeGreaterThanOrEqual(4.5);
      // In dark: the lighter mix, on a menu (#343434) and on 10% of itself there ("Following").
      const share = Number(/^light-dark\(#\w{6}, color-mix\(in srgb, #\w{6} (\d+)%, white\)\)$/.exec(pageInk(hex))![1]) / 100;
      const ink = mix(rgb(hex), rgb("#ffffff"), share);
      expect(contrast(ink, rgb("#343434"))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ink, mix(ink, rgb("#343434"), 0.1))).toBeGreaterThanOrEqual(4.5);
    }
    expect(withAlpha("var(--agent)", 0.1)).toBe("color-mix(in srgb, var(--agent) 10%, transparent)");
  });

  it("ignores messages it doesn't know", () => {
    expect(parseServerMessage(JSON.stringify({ t: "someday" }))).toBeNull();
    expect(parseServerMessage("not json")).toBeNull();
  });
});

describe("presence over the fake server", () => {
  const cleanup: Array<() => void> = [];
  afterEach(() => {
    for (const each of cleanup.splice(0)) each();
  });

  const identity = (userId: string, name: string, readable: (node: string) => boolean): FakeIdentity => ({
    userId,
    name,
    workspaceId: "w_acme",
    canRead: readable,
    canWrite: readable,
  });

  async function until(check: () => boolean, what: string) {
    const start = Date.now();
    while (!check()) {
      if (Date.now() - start > 2_000) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 3));
    }
  }

  it("cuts a private file's node for people who can't list it, and hands out the lowest free colors", async () => {
    const files = new FakeFiles();
    files.create(PRICING, "Pricing.md", "Prices.\n", { userId: "u_alex", name: "Alex Morgan" });
    files.create(PRIVATE, "Offer letter.md", "Private.\n", { userId: "u_alex", name: "Alex Morgan" });
    const identities: Record<string, FakeIdentity> = {
      alex: identity("u_alex", "Alex Morgan", () => true),
      sam: identity("u_sam", "Sam Taylor", (node) => node !== PRIVATE),
    };
    const server = new FakeLiveServer({ authenticate: (token) => identities[token] ?? null, files });
    cleanup.push(() => server.dispose());
    const connect = (token: string, view: { activity: string; node?: string }) => {
      const store = new PresenceStore(identities[token]!.userId);
      const client = new LiveClient({
        tokens: { getToken: async () => ({ token, storageUrl: "http://storage.test", expiresAt: Infinity, refreshAt: Infinity }), invalidate: () => {} },
        tab: `tab-${token}-000000`,
        createSocket: server.createSocket,
        onMessage: (message) => store.apply(message),
      });
      client.setPresence("active", view);
      client.start();
      cleanup.push(() => client.stop());
      return { client, store };
    };
    const alex = connect("alex", { activity: "files", node: PRIVATE });
    const sam = connect("sam", { activity: "files", node: PRICING });
    await until(() => sam.store.getSnapshot().people.length === 2 && alex.store.getSnapshot().people.length === 2, "both listed");

    const alexAsSamSeesHim = sam.store.getSnapshot().people.find((each) => each.userId === "u_alex")!;
    expect(alexAsSamSeesHim.nodes).toEqual([]);
    expect(alexAsSamSeesHim.sessions[0]!.view).toEqual({ activity: "files" });
    const samAsAlexSeesHim = alex.store.getSnapshot().people.find((each) => each.userId === "u_sam")!;
    expect(samAsAlexSeesHim.nodes).toEqual([PRICING]);
    expect(samAsAlexSeesHim.sessions[0]!.view.title).toBe("Pricing.md");

    expect(alexAsSamSeesHim.color).toBe(0);
    expect(samAsAlexSeesHim.color).toBe(1);
  });
});

describe("what the server accepts", () => {
  it("sends an activity id the server's check takes, and a node only when it is a UUID", async () => {
    const { cleanView } = await import("../protocol");
    expect(cleanView({ activity: "" })).toEqual({ activity: "files" });
    expect(cleanView({ activity: "Files Home" })).toEqual({ activity: "files" });
    expect(cleanView({ activity: "design", node: PRICING })).toEqual({ activity: "design", node: PRICING });
    expect(cleanView({ activity: "files", node: "table:public.contacts" })).toEqual({ activity: "files" });
  });

  it("closes an agent's token with 4403: agents don't join live", async () => {
    const files = new FakeFiles();
    const server = new FakeLiveServer({
      authenticate: () => ({ userId: "u_jordan", name: "Jordan Carter", workspaceId: "w_acme", agent: { id: "claude-code", name: "Claude Code" }, canRead: () => true, canWrite: () => true }),
      files,
    });
    const problems: Array<number | string> = [];
    const client = new LiveClient({
      tokens: { getToken: async () => ({ token: "agent", storageUrl: "http://storage.test", expiresAt: Infinity, refreshAt: Infinity }), invalidate: () => {} },
      tab: "tab-agent-000001",
      createSocket: server.createSocket,
      onProblem: (problem) => problems.push(problem.code),
    });
    client.start();
    const start = Date.now();
    while (client.status !== "failed" && Date.now() - start < 2_000) await new Promise((resolve) => setTimeout(resolve, 3));
    expect(client.status).toBe("failed");
    expect(problems).toEqual([4403]);
    client.stop();
    server.dispose();
  });
});
