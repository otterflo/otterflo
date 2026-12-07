import { createPrivateKey, randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { updateYFragment } from "@tiptap/y-tiptap";
import * as encoding from "lib0/encoding";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPageKit } from "@/features/files/editor/page/extensions";
import { PageRoom, type PagePhase } from "@/features/live/page-room";
import { PageText } from "@/features/live/page-text";
import { LiveClient, type LiveTokenSource } from "@/lib/live/live-client";
import { PresenceStore } from "@/lib/live/presence";
import { CHANNEL_SYNC, type ClientView } from "@/lib/live/protocol";

/*
 * The web app's live client against the storage service's live server (contracts/live.md), over
 * real WebSockets. ./run.sh starts a throwaway database, a stand-in key set and the server, then
 * runs this. Opt-in: never part of CI, and skipped when ./run.sh didn't set it up.
 */

const STORAGE = process.env.LIVE_INTEROP_STORAGE_URL ?? "";
const KEY_FILE = process.env.LIVE_INTEROP_KEY_FILE ?? "";
const SERVICE = process.env.LIVE_INTEROP_SERVICE_TOKEN ?? "";
const describeLive = STORAGE && KEY_FILE && SERVICE ? describe : describe.skip;

const text = new PageText(createPageKit());
const BASE = ["# Spring launch brief", "Goals with __bold__ kept *as written*.", "*   loose item\n*   another", "## Timeline", "Dec 25: launch."].join("\n\n") + "\n";

interface Person {
  sub: string;
  name: string;
  roots: Record<string, string[]>;
  act?: { type: "agent"; id: string; name: string };
}

const workspace = randomUUID();
const team = randomUUID();
const privateRoot = versionEight();
const ALL = ["list", "read", "write"];
const ALEX: Person = { sub: "u_alex", name: "Alex Morgan", roots: { "*": ALL, [privateRoot]: ALL } };
const SAM: Person = { sub: "u_sam", name: "Sam Taylor", roots: { "*": ALL } };
const DANA: Person = { sub: "u_dana", name: "Dana Brooks", roots: { [team]: ["list", "read"] } };
const AGENT: Person = { sub: "u_jordan", name: "Jordan Carter", roots: { "*": ALL }, act: { type: "agent", id: "claude-code", name: "Claude Code" } };

let key: { kid: string; pem: string };
let brief = "";
let secret = "";
let notes = "";
const clients: LiveClient[] = [];
const rooms: PageRoom[] = [];

/** A version-8 UUID: only private roots have them. */
function versionEight(): string {
  const hex = randomUUID().replace(/-/g, "").split("");
  hex[12] = "8";
  hex[16] = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** An access token, signed with the stand-in key (contracts/access-token.md, "Format"). */
function mint(person: Person): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "EdDSA", typ: "JWT", kid: key.kid });
  const payload = encode({
    iss: "otterflo-api",
    aud: "otterflo-storage",
    sub: person.sub,
    ws: workspace,
    name: person.name,
    roots: person.roots,
    ...(person.act ? { act: person.act } : {}),
    iat: now,
    exp: now + 600,
    jti: randomUUID(),
  });
  const signature = sign(null, Buffer.from(`${header}.${payload}`), createPrivateKey(key.pem)).toString("base64url");
  return `${header}.${payload}.${signature}`;
}

function tokensOf(person: Person): LiveTokenSource {
  return {
    getToken: async () => ({ token: mint(person), storageUrl: STORAGE, expiresAt: Date.now() + 600_000, refreshAt: Date.now() + 540_000 }),
    invalidate: () => {},
  };
}

async function call(method: string, path: string, options: { token: string; body?: string | object; type?: string }): Promise<Response> {
  const body = typeof options.body === "object" ? JSON.stringify(options.body) : options.body;
  const type = options.type ?? (typeof options.body === "object" ? "application/json" : "text/markdown");
  const response = await fetch(`${STORAGE}${path}`, { method, headers: { authorization: `Bearer ${options.token}`, ...(body !== undefined ? { "content-type": type } : {}) }, body });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response;
}

const versionText = async (person: Person, node: string, version: number) => (await call("GET", `/v1/nodes/${node}/content?version=${version}`, { token: mint(person) })).text();
const versions = async (node: string) =>
  ((await (await call("GET", `/v1/nodes/${node}/versions`, { token: mint(ALEX) })).json()) as { versions: Array<{ version: number; createdBy: { userId: string; agent?: { name: string } | null }; editors: Array<{ userId: string }> }> }).versions;

async function until(check: () => boolean | Promise<boolean>, what: string, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function connect(person: Person, tab: string, view: ClientView) {
  const presence = new PresenceStore(person.sub);
  const client = new LiveClient({ tokens: tokensOf(person), tab, onMessage: (message) => presence.apply(message) });
  client.setPresence("active", view);
  client.start();
  clients.push(client);
  return { client, presence };
}

function pageFor(client: LiveClient, person: Person, node = brief) {
  const phases: PagePhase[] = [];
  const room = new PageRoom({ client, node, body: "whole", text, loadText: (version) => versionText(person, node, version), flushDelayMs: 100 });
  room.subscribe(() => {
    const phase = room.getSnapshot().phase;
    if (phases[phases.length - 1] !== phase) phases.push(phase);
  });
  room.setUser({ userId: person.sub, name: person.name, color: "#2563EB", session: client.session });
  rooms.push(room);
  return { room, phases };
}

const pageText = (room: PageRoom, base = BASE) => text.fileText(room.pageDoc(), base, "whole");

/** Types into a page, as an editor would: the document becomes this text. */
function type(room: PageRoom, content: string): void {
  room.doc.transact(() => updateYFragment(room.doc, room.fragment, text.docOf(content), { mapping: new Map(), isOMark: new Map() }), "typing");
}

describeLive("the live client against the storage service's live server", () => {
  beforeAll(async () => {
    key = JSON.parse(readFileSync(KEY_FILE, "utf8")) as { kid: string; pem: string };
    const service = { authorization: `Bearer ${SERVICE}`, "content-type": "application/json" };
    const internal = async (path: string, body: object) => {
      const response = await fetch(`${STORAGE}/internal/v1${path}`, { method: "POST", headers: service, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
    };
    await internal("/workspaces", { workspaceId: workspace, name: "Acme" });
    await internal(`/workspaces/${workspace}/roots`, { rootId: team, name: "Marketing" });
    await internal(`/workspaces/${workspace}/roots`, { rootId: privateRoot, name: "My files", private: true });
    const created = async (root: string, name: string, body: string) =>
      ((await (await call("POST", `/v1/files?parentId=${root}&name=${encodeURIComponent(name)}`, { token: mint(ALEX), body })).json()) as { node: { id: string } }).node.id;
    brief = await created(team, "Brief.md", BASE);
    secret = await created(privateRoot, "Offer letter.md", "Private.\n");
    notes = await created(team, "Notes.md", "Notes.\n");
  });

  afterAll(() => {
    for (const room of rooms) room.dispose();
    for (const client of clients) client.stop();
  });

  it("lists everyone, and cuts the node of a private file from people who can't list it", async () => {
    const alex = connect(ALEX, "interop-alex-presence", { activity: "files", node: secret });
    const sam = connect(SAM, "interop-sam-presence", { activity: "files", node: brief });
    await until(() => alex.presence.getSnapshot().people.length === 2 && sam.presence.getSnapshot().people.length === 2, "both listed");
    const alexForSam = sam.presence.getSnapshot().people.find((person) => person.userId === "u_alex")!;
    expect(alexForSam.nodes).toEqual([]);
    expect(alexForSam.sessions[0]!.view).toEqual({ activity: "files" });
    const samForAlex = alex.presence.getSnapshot().people.find((person) => person.userId === "u_sam")!;
    expect(samForAlex.nodes).toEqual([brief]);
    expect(samForAlex.sessions[0]!.view.title).toBe("Brief.md");
    expect(new Set([alexForSam.color, samForAlex.color]).size).toBe(2);
    alex.client.stop();
    sam.client.stop();
  });

  let alexPage: ReturnType<typeof pageFor>;
  let samPage: ReturnType<typeof pageFor>;
  let alexClient: LiveClient;
  let samClient: LiveClient;
  const samTab = "interop-sam-page-0001";

  it("seeds the page once, and both tabs end up with it", async () => {
    alexClient = connect(ALEX, "interop-alex-page-001", { activity: "files", node: brief }).client;
    alexPage = pageFor(alexClient, ALEX);
    await until(() => alexPage.room.getSnapshot().phase === "ready", "Alex's room");
    samClient = connect(SAM, samTab, { activity: "files", node: brief }).client;
    samPage = pageFor(samClient, SAM);
    await until(() => samPage.room.getSnapshot().phase === "ready", "Sam's room");
    expect(alexPage.phases).toContain("seeding");
    expect(samPage.phases).not.toContain("seeding");
    expect(pageText(alexPage.room)).toBe(BASE);
    expect(pageText(samPage.room)).toBe(BASE);
    expect(alexPage.room.getSnapshot().generation).toBe(samPage.room.getSnapshot().generation);
  });

  it("passes each person's awareness to the other, under the session the server gave them", async () => {
    await until(
      () => alexPage.room.getPeople().some((each) => each.userId === "u_sam") && samPage.room.getPeople().some((each) => each.userId === "u_alex"),
      "each other in the room",
    );
    expect(samPage.room.getPeople().find((each) => each.userId === "u_alex")).toMatchObject({ name: "Alex Morgan", session: alexClient.session });
    expect(alexPage.room.getPeople().find((each) => each.userId === "u_sam")).toMatchObject({ name: "Sam Taylor", session: samClient.session });
  });

  it("converges on both people's edits", async () => {
    type(samPage.room, pageText(samPage.room).replace("Dec 25: launch.", "Dec 25: launch, with the waitlist email."));
    type(alexPage.room, pageText(alexPage.room).replace("# Spring launch brief", "# Spring launch brief, final"));
    await until(
      () => pageText(alexPage.room).includes("waitlist") && pageText(alexPage.room).includes("final") && pageText(alexPage.room) === pageText(samPage.room),
      "both edits on both pages",
    );
  });

  it("saves through the writer as a version, with who edited and every untouched byte", async () => {
    await until(async () => (await versions(brief))[0]!.version >= 2, "a save", 15_000);
    const latest = (await versions(brief))[0]!;
    const saved = await versionText(ALEX, brief, latest.version);
    expect(saved).toContain("Goals with __bold__ kept *as written*.");
    expect(saved).toContain("*   loose item\n*   another");
    expect(saved).toContain("waitlist");
    // Both typed before the save: the version is the last one's, and both are its editors, the last first.
    expect(latest.createdBy.userId).toBe("u_alex");
    expect(latest.editors.map((editor) => editor.userId)).toEqual(["u_alex", "u_sam"]);
    await until(() => alexPage.room.getSnapshot().version === latest.version && samPage.room.getSnapshot().version === latest.version, "both on the saved version");
  });

  it("merges an outside version (an agent's write) into the live page", async () => {
    const latest = (await versions(brief))[0]!.version;
    const current = await versionText(ALEX, brief, latest);
    const theirs = current.replace("## Timeline", "## Timeline\n\nDec 15: press kit, from Claude Code.");
    await call("PUT", `/v1/nodes/${brief}/content?baseVersion=${latest}`, { token: mint(AGENT), body: theirs });
    await until(() => pageText(alexPage.room).includes("from Claude Code") && pageText(samPage.room).includes("from Claude Code"), "the merge on both pages");
    const agentVersion = (await versions(brief)).find((each) => each.createdBy.agent?.name === "Claude Code")!;
    expect(agentVersion.version).toBe(latest + 1);
    expect(agentVersion.editors).toEqual([]);
    expect(samPage.room.getSnapshot().outside).toMatchObject({ version: agentVersion.version, kind: "update", by: { agent: { name: "Claude Code" } } });
    await until(() => alexPage.room.getSnapshot().version! >= agentVersion.version, "the room past the agent's version");
  });

  it("keeps a read-only person's edits out of the page", async () => {
    const dana = connect(DANA, "interop-dana-page-001", { activity: "files", node: brief }).client;
    const danaPage = pageFor(dana, DANA);
    await until(() => danaPage.room.getSnapshot().phase === "ready", "Dana's room");
    expect(danaPage.room.getSnapshot().readOnly).toBe(true);
    expect(danaPage.room.getSnapshot().writer).toBe(false);
    // The client never sends a read-only tab's edits; send one anyway, as a crafted client would.
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(danaPage.room.doc));
    const before = Y.encodeStateVector(copy);
    copy.transact(() =>
      updateYFragment(copy, copy.getXmlFragment("page"), text.docOf(pageText(danaPage.room).replace("Dec 25", "Dec 31")), { mapping: new Map(), isOMark: new Map() }),
    );
    const encoder = encoding.createEncoder();
    syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(copy, before));
    expect(dana.sendFrame(CHANNEL_SYNC, brief, encoding.toUint8Array(encoder))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(pageText(alexPage.room)).not.toContain("Dec 31");
    expect(pageText(samPage.room)).not.toContain("Dec 31");
  });

  it("never asks a read-only first joiner to seed: it waits for someone who can write", async () => {
    const dana = connect(DANA, "interop-dana-notes-01", { activity: "files", node: notes }).client;
    const danaNotes = pageFor(dana, DANA, notes);
    await until(() => danaNotes.room.getSnapshot().phase === "waiting", "Dana waiting");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(danaNotes.phases).not.toContain("seeding");
    const alex = connect(ALEX, "interop-alex-notes-01", { activity: "files", node: notes }).client;
    const alexNotes = pageFor(alex, ALEX, notes);
    await until(() => alexNotes.room.getSnapshot().phase === "ready" && danaNotes.room.getSnapshot().phase === "ready", "both ready after Alex seeds");
    expect(alexNotes.phases).toContain("seeding");
    expect(text.fileText(danaNotes.room.pageDoc(), "Notes.\n", "whole")).toBe("Notes.\n");
  });

  it("comes back as the same session when the tab reconnects within 30 seconds", async () => {
    const before = samClient.session;
    expect(before).toBeTruthy();
    samClient.stop();
    const again = connect(SAM, samTab, { activity: "files", node: brief });
    await until(() => again.client.session !== null, "Sam welcomed back");
    expect(again.client.session).toBe(before);
  });
});
