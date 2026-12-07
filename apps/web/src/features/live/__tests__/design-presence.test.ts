import { afterEach, describe, expect, it } from "vitest";
import { FakeFiles, FakeLiveServer, type FakeIdentity } from "@/lib/live/fake-server";
import type { PresenceRoom } from "@/lib/live/presence-room";
import { designMarks } from "../design-presence";
import { LiveSession } from "../session";

/*
 * People on a design over the fake server (contracts/live.md, "Awareness", `design`): two sessions
 * open the same design's presence room the way the design view does, and each sees the other's
 * pointer, artboard and selected layers.
 */

const DESIGN = "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091";
const ALEX = { userId: "u_alex", name: "Alex Morgan" };
const SAM = { userId: "u_sam", name: "Sam Taylor" };

const identity = (person: { userId: string; name: string }): FakeIdentity => ({ ...person, workspaceId: "w_acme", canRead: () => true, canWrite: () => true });
const IDENTITIES: Record<string, FakeIdentity> = { "token-alex": identity(ALEX), "token-sam": identity(SAM) };

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const each of cleanup.splice(0).reverse()) each();
});

async function until(check: () => boolean, what: string, timeoutMs = 2_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

type RoomCode = { PresenceRoom: typeof PresenceRoom };

function setup() {
  const files = new FakeFiles();
  files.create(DESIGN, "Launch ads", "", { userId: ALEX.userId, name: ALEX.name, agent: null });
  const server = new FakeLiveServer({ authenticate: (token) => IDENTITIES[token] ?? null, files });
  cleanup.push(() => server.dispose());
  const open = async (token: string, me: { userId: string; name: string }, loadPresenceRoom?: () => Promise<RoomCode>) => {
    const session = new LiveSession({
      workspaceId: "w_acme",
      me,
      tokens: { getToken: async () => ({ token, storageUrl: "http://storage.test", expiresAt: Infinity, refreshAt: Infinity }), invalidate: () => {} },
      createSocket: server.createSocket,
      probe: async () => "unknown",
      loadPresenceRoom,
    });
    session.start();
    cleanup.push(() => session.stop());
    await until(() => session.status === "live", `${me.name} live`);
    return session;
  };
  return { server, open };
}

/** What the design view's hook does once it holds the room: who this tab is, then the design state. */
function show(session: LiveSession, room: PresenceRoom, color: string, design: { pointer: { x: number; y: number } | null; selection: string[]; artboard: string | null }) {
  room.awareness.setLocalStateField("user", { userId: session.me.userId, name: session.me.name, color });
  room.awareness.setLocalStateField("session", session.presence.getSnapshot().session);
  room.awareness.setLocalStateField("design", design);
}

const marksOf = (room: PresenceRoom) => designMarks(room.awareness.getStates() as Map<number, Record<string, unknown> | null>, room.awareness.clientID);

/**
 * Loads the room's code the way a browser may resolve two `import()`s of it: the first one asked
 * for lands last. `landed` settles once every load asked for so far has.
 */
function outOfOrderLoader() {
  const loads: Promise<unknown>[] = [];
  const load = (): Promise<RoomCode> => {
    const first = loads.length === 0;
    const loaded = import("@/lib/live/presence-room").then(async (code) => {
      if (first) await new Promise((resolve) => setTimeout(resolve, 20));
      return code;
    });
    loads.push(loaded);
    return loaded;
  };
  return { load, landed: () => Promise.all(loads).then(() => new Promise((resolve) => setTimeout(resolve, 20))) };
}

describe("people on a design", () => {
  it("shows Alex's pointer and selected layers to Sam, in Alex's color", async () => {
    const { open } = setup();
    const alex = await open("token-alex", ALEX);
    const sam = await open("token-sam", SAM);
    const alexHold = alex.presenceRoom(DESIGN);
    const samHold = sam.presenceRoom(DESIGN);
    const [alexRoom, samRoom] = await Promise.all([alexHold.room, samHold.room]);
    show(alex, alexRoom, "#2563EB", { pointer: { x: 120, y: 480 }, selection: ["l1", "l2"], artboard: "a1" });
    show(sam, samRoom, "#0F766E", { pointer: null, selection: [], artboard: null });
    await until(() => marksOf(samRoom).some((mark) => mark.pointer?.x === 120), "Alex's pointer at Sam's");
    expect(marksOf(samRoom)).toEqual([{ key: String(alexRoom.awareness.clientID), userId: "u_alex", name: "Alex Morgan", color: "#2563EB", pointer: { x: 120, y: 480 }, artboard: "a1", oids: ["l1", "l2"] }]);
    alexRoom.awareness.setLocalStateField("design", { pointer: { x: 300, y: 90 }, selection: ["l3"], artboard: "a2" });
    await until(() => marksOf(samRoom)[0]?.pointer?.x === 300, "Alex's pointer moving at Sam's");
    expect(marksOf(samRoom)[0]).toMatchObject({ artboard: "a2", oids: ["l3"] });
    expect(marksOf(alexRoom)).toMatchObject([{ userId: "u_sam", name: "Sam Taylor", color: "#0F766E", pointer: null }]);
  });

  it("still reaches Sam when the design view mounts twice and the first load lands last (React's double mount)", async () => {
    const { server, open } = setup();
    const loader = outOfOrderLoader();
    const alex = await open("token-alex", ALEX, loader.load);
    const sam = await open("token-sam", SAM);
    // Mount, unmount, mount: the hook takes the room, lets it go and takes it again.
    const first = alex.presenceRoom(DESIGN);
    first.release();
    const second = alex.presenceRoom(DESIGN);
    const alexRoom = await second.room;
    await loader.landed();
    const samRoom = await sam.presenceRoom(DESIGN).room;
    await until(() => alexRoom.status === "joined", "Alex's room joined");
    show(alex, alexRoom, "#2563EB", { pointer: { x: 40, y: 60 }, selection: ["l1"], artboard: "a1" });
    show(sam, samRoom, "#0F766E", { pointer: null, selection: [], artboard: null });
    await until(() => marksOf(samRoom).some((mark) => mark.userId === "u_alex" && mark.pointer?.x === 40), "Alex's pointer at Sam's");
    // The tab never left the room it shows.
    const alexSession = alex.sessionId;
    expect(server.sent.filter((each) => each.session === alexSession && each.message.t === "left")).toEqual([]);
    second.release();
  });

  it("keeps one room for the file while it is let go of and taken again, and leaves once nobody holds it", async () => {
    const { server, open } = setup();
    const alex = await open("token-alex", ALEX);
    const sam = await open("token-sam", SAM);
    const samRoom = await sam.presenceRoom(DESIGN).room;
    show(sam, samRoom, "#0F766E", { pointer: null, selection: [], artboard: null });
    const first = alex.presenceRoom(DESIGN);
    const room = await first.room;
    first.release();
    const again = alex.presenceRoom(DESIGN);
    expect(await again.room).toBe(room);
    await until(() => room.status === "joined", "joined");
    show(alex, room, "#2563EB", { pointer: { x: 5, y: 5 }, selection: [], artboard: null });
    await until(() => marksOf(samRoom).some((mark) => mark.userId === "u_alex"), "Alex at Sam's");
    again.release();
    // Nobody holds it now: it leaves, and Alex goes from Sam's canvas.
    await until(() => !marksOf(samRoom).some((mark) => mark.userId === "u_alex"), "Alex gone from Sam's");
    expect(server.sent.filter((each) => each.message.t === "room" && each.session === alex.sessionId)).toHaveLength(1);
  });

  it("says who it is again when the server starts its place in the room over", async () => {
    const { open } = setup();
    const alex = await open("token-alex", ALEX);
    const sam = await open("token-sam", SAM);
    const alexRoom = await alex.presenceRoom(DESIGN).room;
    const samRoom = await sam.presenceRoom(DESIGN).room;
    await until(() => alexRoom.status === "joined" && samRoom.status === "joined", "both joined");
    show(alex, alexRoom, "#2563EB", { pointer: null, selection: ["l7"], artboard: "a1" });
    show(sam, samRoom, "#0F766E", { pointer: null, selection: [], artboard: null });
    await until(() => marksOf(samRoom).some((mark) => mark.oids.includes("l7")), "Alex's selection at Sam's");
    // A second join from the same tab: the server drops Alex's entries and sends `room` again.
    alex.client.send({ t: "join", node: DESIGN, kind: "presence" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(marksOf(samRoom).find((mark) => mark.userId === "u_alex")?.oids).toEqual(["l7"]);
  });
});
