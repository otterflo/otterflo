import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunningRow } from "@/features/runs/running";
import { compactId } from "@/lib/links";
import type { CodeChange } from "../list";

vi.mock("@/lib/api", () => ({ api: {} }));
const { changeTarget, codePlace, isChange } = await import("../place");
const { noCode, unreadWords } = await import("../repos");
const { inPanelOrder, lastChange, startWith } = await import("../start");

const APP = "39024067-fca1-4554-aa58-8d0309da4656";
const CHAT = "68152bb3-8f47-4e2b-b5e9-a6b2f6a98882";
const change = (over: Partial<CodeChange> = {}) =>
  ({ id: `${APP}:214`, mountId: APP, name: "acme-app", number: 214, title: "The customer list opens faster", state: "open", ready: null, chatId: null, taskId: null, ...over }) as CodeChange;

describe("where somebody is in Code", () => {
  const repo = `acme-app-${compactId(APP)}`;

  it("reads a list, a repository or a change from the address", () => {
    expect(codePlace("/w/acme/code/merged", {})).toEqual({ list: "merged", mountId: null, change: null });
    expect(codePlace(`/w/acme/repos/${repo}`, { repo })).toEqual({ list: null, mountId: APP, change: null });
    expect(codePlace(`/w/acme/repos/${repo}/pulls/214/files`, { repo, number: "214" }).change).toEqual({ mountId: APP, number: 214, chatId: null, taskId: null });
    expect(codePlace(`/w/acme/repos/${repo}/changes/ENG-12`, { repo, conversation: "ENG-12" }).change).toEqual({ mountId: APP, number: null, chatId: null, taskId: "ENG-12" });
    expect(codePlace(`/w/acme/repos/${repo}/changes/x`, { repo, conversation: compactId(CHAT) }).change).toMatchObject({ chatId: CHAT, taskId: null });
    expect(codePlace("/w/acme/code", {})).toEqual({ list: null, mountId: null, change: null });
  });

  it("knows a change's row by its number, or by whose work it is while it has none", () => {
    const at = { mountId: APP, number: 214, chatId: null, taskId: null };
    // The row knows the chat and the address doesn't: still the same.
    expect(isChange(change({ chatId: CHAT }), at)).toBe(true);
    expect(isChange(change({ number: 215 }), at)).toBe(false);
    expect(isChange(change({ mountId: "other" }), at)).toBe(false);
    const branch = change({ number: null, chatId: CHAT });
    expect(isChange(branch, { ...at, number: null, chatId: CHAT })).toBe(true);
    // Two branches nobody may open are not the same one.
    expect(isChange(change({ number: null }), { ...at, number: null })).toBe(false);
    expect(isChange(change(), null)).toBe(false);
  });

  it("leads to its page, and nowhere for the branch of a conversation the reader can't open", () => {
    expect(changeTarget(change())?.params).toEqual({ repo, number: "214" });
    expect(changeTarget(change({ number: null, taskId: "ENG-12", chatId: CHAT }))?.params).toEqual({ repo, conversation: "ENG-12" });
    expect(changeTarget(change({ number: null, chatId: CHAT }))?.params).toEqual({ repo, conversation: compactId(CHAT) });
    expect(changeTarget(change({ number: null }))).toBeNull();
  });
});

describe("why there is no code", () => {
  const status = (over: object = {}) => ({ configured: true, installation: null, ...over }) as Parameters<typeof noCode>[0]["status"];

  it("is one thing at a time, and nothing while it isn't known", () => {
    expect(noCode({ repos: [{}], status: undefined })).toBeNull();
    expect(noCode({ repos: undefined, status: undefined })).toBeNull();
    expect(noCode({ repos: [], status: undefined })).toBeNull();
    expect(noCode({ repos: [], status: status({ configured: false }) })).toBe("not_set_up");
    expect(noCode({ repos: [], status: status() })).toBe("not_connected");
    expect(noCode({ repos: [], status: status({ installation: { account: "acme" } }) })).toBe("no_repository");
  });

  it("says why GitHub couldn't be read, and not that something is gone", () => {
    expect(unreadWords({}, "rate_limited")).toMatch(/limit is used up/);
    expect(unreadWords({}, "unreachable")).toMatch(/didn't answer/);
    expect(unreadWords({ statusReason: "suspended" }, "disconnected")).toBe("The GitHub app is suspended on GitHub.");
    expect(unreadWords({ statusReason: null }, "disconnected")).toBe("GitHub isn't connected.");
  });
});

describe("what Code opens with", () => {
  const repos = [{ id: "website" }, { id: APP }];
  const runs = [{ id: "run-1", target: { chatId: CHAT }, status: "waiting_approval", waiting: { kind: "approval", label: "Merge" }, agentName: "Otterflo", agents: null }] as unknown as RunningRow[];
  const faster = change();
  const asks = change({ number: 217, id: `${APP}:217`, chatId: CHAT });

  it("is the one from last time while it is open, else the first in the panel, else nothing", () => {
    const last = { mountId: APP, number: 214, chatId: null, taskId: null };
    expect(startWith({ last, open: [asks, faster], repos, runs })).toBe(faster);
    expect(startWith({ last: { ...last, number: 200 }, open: [faster, asks], repos, runs })).toBe(asks);
    expect(startWith({ last: null, open: [], repos, runs })).toBeNull();
    // One of a repository that was taken out of Files isn't in the panel.
    expect(startWith({ last: null, open: [change({ mountId: "gone" })], repos, runs })).toBeNull();
  });

  it("goes through the repositories by team folder, then by name", () => {
    const of = (name: string, teamId: string) => ({ id: name, name, teamId });
    expect(inPanelOrder([of("web", "dev"), of("tools", "gen"), of("api", "dev"), of("old", "left")], [{ id: "gen" }, { id: "dev" }]).map(({ id }) => id)).toEqual(["tools", "api", "web"]);
  });

  afterEach(() => vi.unstubAllGlobals());
  it("doesn't trust what a device kept", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: () => kept.get("it") ?? null, setItem: () => undefined, removeItem: () => undefined });
    expect(lastChange("ws")).toBeNull();
    kept.set("it", JSON.stringify({ mountId: APP, number: 214, chatId: null, taskId: null }));
    expect(lastChange("ws")).toMatchObject({ number: 214 });
    kept.set("it", JSON.stringify("214"));
    expect(lastChange("ws")).toBeNull();
  });
});
