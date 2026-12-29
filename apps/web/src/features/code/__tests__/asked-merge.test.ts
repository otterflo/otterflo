import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { Approval } from "@/features/chats/run-types";
import { PullScope } from "@/features/github/pull/context";
import { createFakePullApi, fakeState, NOW, PAGE_READY, WHERE } from "@/features/github/pull/fixtures";
import { rememberMethod } from "@/features/github/pull/format";
import type { RunningRow } from "@/features/runs/running";

vi.mock("@/lib/api", () => ({ api: {} }));
const { DecisionCard } = await import("@/features/swarms/decision-card");
const { ASK_TO_MERGE } = await import("@/features/swarms/fixtures");
const { APP_SLUG, drawAt } = await import("./code-app");
const { askedToMerge, besideMerge } = await import("../asked-merge");
const { useChangeActs } = await import("../change-acts");
const { offersMerge, changeView } = await import("../change-view");

const ME = "u_alex";
const card = (over: Partial<Approval> = {}): Approval => ({
  id: "card-1",
  runId: "run-1",
  tool: "ask_to_merge",
  title: "Merge #318 Return Retry-After on rate-limited responses?",
  details: "",
  input: { repo: PAGE_READY.repo, number: PAGE_READY.number, headSha: PAGE_READY.headSha },
  requestedFor: { userId: ME, name: "Alex Morgan" },
  createdAt: "2026-12-27T08:00:00Z",
  status: "pending",
  decision: null,
  message: null,
  decidedAt: null,
  expiresAt: null,
  ...over,
});
const run = (over: Partial<RunningRow> = {}): RunningRow => ({
  id: "run-1",
  kind: "chat",
  title: "Rate limits",
  taskKey: null,
  target: { chatId: "chat-1" },
  status: "waiting_approval",
  waiting: { kind: "approval", label: "Merge #318 Return Retry-After on rate-limited responses?" },
  step: null,
  stepParts: null,
  place: null as unknown as RunningRow["place"],
  startedAt: "2026-12-27T08:00:00Z",
  costUsd: null,
  agentName: "Otterflo",
  startedBy: { userId: ME, name: "Alex Morgan" },
  canStop: true,
  stopping: false,
  agents: null,
  ...over,
});

describe("an agent that asks to merge the change on the page", () => {
  it("is found by its repository and number, for the person it asks", () => {
    expect(askedToMerge([card()], PAGE_READY, ME)).toEqual({ approvalId: "card-1", runId: "run-1", headSha: PAGE_READY.headSha, alsoAsks: null });
    // GitHub's names don't mind their capitals.
    expect(askedToMerge([card({ input: { repo: PAGE_READY.repo.toUpperCase(), number: PAGE_READY.number } })], PAGE_READY, ME)).toMatchObject({ approvalId: "card-1", headSha: null });
    expect(askedToMerge([card({ tool: "otterflo:ask_to_merge" })], PAGE_READY, ME)).not.toBeNull();
    for (const other of [
      card({ requestedFor: { userId: "u_sam", name: "Sam Taylor" } }),
      card({ status: "denied" }),
      card({ tool: "git_push" }),
      card({ input: { repo: PAGE_READY.repo, number: 7 } }),
      card({ input: { repo: "acme/website", number: PAGE_READY.number } }),
    ])
      expect(askedToMerge([other], PAGE_READY, ME)).toBeNull();
  });

  it("leaves nothing more to say than its tag, unless it asks something else too", () => {
    const asked = askedToMerge([card()], PAGE_READY, ME)!;
    expect(besideMerge(run(), asked, ME)).toBeNull();
    const push = card({ id: "card-2", tool: "git_push", title: "Push 2 commits" });
    expect(besideMerge(run(), askedToMerge([push, card()], PAGE_READY, ME)!, ME)).toEqual({ state: "asks", text: "Push 2 commits" });
    // Another agent on the same change still says what it does.
    expect(besideMerge(run({ id: "run-2", status: "running", waiting: null }), asked, ME)).toEqual({ state: "working", text: "Otterflo is still working on this" });
  });

  it("is answered by a Merge that is on the page, not by another button", () => {
    expect(offersMerge(changeView(PAGE_READY))).toBe(true);
    const at = (state: "conflicts" | "checks_pending") => changeView({ ...PAGE_READY, merge: { ...PAGE_READY.merge, state, autoMerge: { ...PAGE_READY.merge.autoMerge, shown: false, enabled: null } } });
    expect(offersMerge(at("conflicts"))).toBe(false);
    // It waits for the checks, on the page as on the card.
    expect(offersMerge(at("checks_pending"))).toBe(true);
  });
});

describe("Merge on the page", () => {
  const merge = async (yes: (() => Promise<void>) | null, refused?: Error) => {
    const api = createFakePullApi(fakeState(PAGE_READY));
    const own = vi.spyOn(api, "merge").mockImplementation(() => (refused ? Promise.reject(refused) : Promise.resolve({ merged: true } as never)));
    const client = new QueryClient();
    let press: () => void = () => undefined;
    const Acts = () => {
      const acts = useChangeActs(yes);
      press = () => acts.run("merge");
      return null;
    };
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(PullScope, { value: { api, where: WHERE, page: PAGE_READY, now: NOW }, children: createElement(Acts) })));
    press();
    await vi.waitFor(() => expect(client.isMutating()).toBe(0));
    return own;
  };

  it("gives the agent its yes, once, and merges by itself when nobody asked", async () => {
    const yes = vi.fn(() => Promise.resolve());
    expect(await merge(yes)).not.toHaveBeenCalled();
    expect(yes).toHaveBeenCalledTimes(1);
    expect(await merge(null)).toHaveBeenCalledWith(WHERE.mountId, WHERE.number, { method: "squash", sha: PAGE_READY.headSha });
  });

  it("keeps the way of merging somebody picked, which an answer has no word for", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value), removeItem: (key: string) => void stored.delete(key) });
    rememberMethod(WHERE.mountId, "rebase");
    const yes = vi.fn(() => Promise.resolve());
    expect(await merge(yes)).toHaveBeenCalledWith(WHERE.mountId, WHERE.number, expect.objectContaining({ method: "rebase" }));
    expect(yes).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("the card in the chat that asks for the merge", () => {
  const button = async (path: string, repo = "acme/acme-app") => {
    const approval = { ...ASK_TO_MERGE, input: { repo, number: 318 }, requestedFor: { userId: ME, name: "Alex Morgan" } } as Approval;
    const page = await drawAt(path, () => createElement(DecisionCard, { approval, agent: { id: "otterflo" }, agentName: "Otterflo", viewerId: ME, deciding: undefined, onDecide: () => undefined }));
    const merge = page.querySelectorAll("button").find((each) => each.textContent?.startsWith("Merge"))!;
    return merge.getAttribute("class")!.split(" ").includes("bg-primary") ? "filled" : "white";
  };

  it("leaves the filled button to the change's own page while that is open, and to no other page", async () => {
    expect(await button(`/repos/${APP_SLUG}/pulls/318`)).toBe("white");
    expect(await button(`/repos/${APP_SLUG}/pulls/319`)).toBe("filled");
    expect(await button(`/repos/${APP_SLUG}/pulls/318`, "acme/acme-website")).toBe("filled");
    expect(await button("/code/open")).toBe("filled");
  });
});
