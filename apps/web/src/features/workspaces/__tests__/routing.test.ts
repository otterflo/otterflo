import { describe, expect, it, vi } from "vitest";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import type { WorkspaceAddress } from "../api";
import { homeWorkspace } from "../last-workspace";
import { homeDecision, workspaceDecision } from "../routing";

const ID = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const HEX = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";

const fernway: WorkspaceSummary = { id: "ws-fernway", name: "Fernway Software", slug: "fernway", role: "owner" };
const harbor: WorkspaceSummary = { id: "ws-harbor", name: "Harbor Collective", slug: "harbor-collective", role: "member" };

const me = (workspaces: WorkspaceSummary[], activeWorkspaceId: string | null = null): Me => ({
  user: { id: "u1", name: "Alex Morgan", email: "alex@fernway.example", image: null },
  workspaces,
  activeWorkspaceId,
});

const address = (partial: Partial<WorkspaceAddress>): WorkspaceAddress => ({
  slug: "tidewater",
  currentSlug: "tidewater",
  member: false,
  workspace: null,
  joinRequest: null,
  ...partial,
});

describe("where / goes", () => {
  it("opens the workspace this browser used last, else the only one, else asks", () => {
    expect(homeWorkspace(me([fernway, harbor]), "ws-harbor")).toBe(harbor);
    expect(homeWorkspace(me([fernway]), null)).toBe(fernway);
    expect(homeWorkspace(me([fernway]), "ws-gone")).toBe(fernway);
    // Several and none remembered: the picker (W90), even with a session's active workspace.
    expect(homeWorkspace(me([fernway, harbor], "ws-harbor"), null)).toBeNull();
  });

  it("sends / and old links to the same page in that workspace", () => {
    expect(homeDecision(me([fernway, harbor]), "/", "", "ws-harbor")).toEqual({ go: "/w/harbor-collective" });
    expect(homeDecision(me([fernway]), "/", `?file=${ID}`, null)).toEqual({ go: `/w/fernway/files/${HEX}` });
    expect(homeDecision(me([fernway]), "/tasks/MKT-12", "", null)).toEqual({ go: "/w/fernway/tasks/MKT-12" });
    expect(homeDecision(me([fernway]), `/chats/${ID}`, "", null)).toEqual({ go: `/w/fernway/chats/${HEX}` });
    expect(homeDecision(me([fernway]), "/settings/members", "", null)).toEqual({ go: "/w/fernway/settings/members" });
  });

  it("asks which workspace when none is known, keeping the page for after", () => {
    expect(homeDecision(me([fernway, harbor]), "/", "", null)).toEqual({ pick: "" });
    expect(homeDecision(me([fernway, harbor]), "/tasks/MKT-12", "?x=1", null)).toEqual({ pick: "/tasks/MKT-12?x=1" });
  });

  it("leaves paths that never were workspace pages", () => {
    expect(homeDecision(me([fernway]), "/nowhere", "", null)).toBeNull();
  });
});

describe("/w/{slug}", () => {
  const never = () => Promise.reject(new Error("not asked"));

  it("opens a workspace the person is in without asking the API", async () => {
    const resolve = vi.fn(never);
    expect(await workspaceDecision(me([fernway, harbor]), "harbor-collective", "/w/harbor-collective/inbox", resolve, never)).toEqual({
      kind: "member",
      workspaceId: "ws-harbor",
    });
    expect(resolve).not.toHaveBeenCalled();
  });

  it("puts capitals right", async () => {
    expect(await workspaceDecision(me([fernway]), "Fernway", "/w/Fernway/tasks/MKT-1?view=list", never, never)).toEqual({
      go: "/w/fernway/tasks/MKT-1?view=list",
    });
  });

  it("follows an old slug to the current one, page and query kept", async () => {
    const resolve = async () => address({ slug: "fernway", currentSlug: "fernway-hq", member: true, workspace: { ...fernway, slug: "fernway-hq" } });
    expect(await workspaceDecision(me([{ ...fernway, slug: "fernway-hq" }]), "fernway", `/w/fernway/chats/${HEX}?a=1`, resolve, never)).toEqual({
      go: `/w/fernway-hq/chats/${HEX}?a=1`,
    });
  });

  it("shows W89 to someone outside, with only the address", async () => {
    const outside = address({ joinRequest: null });
    expect(await workspaceDecision(me([fernway]), "tidewater", "/w/tidewater/chats/q4", async () => outside, never)).toEqual({
      kind: "outsider",
      address: outside,
    });
  });

  it("shows W89c where no workspace is", async () => {
    expect(await workspaceDecision(me([fernway]), "fernwey", "/w/fernwey", async () => null, never)).toEqual({ kind: "missing", slug: "fernwey" });
  });

  it("opens a workspace joined since `me` was read", async () => {
    const tidewater: WorkspaceSummary = { id: "ws-tide", name: "Tidewater Studio", slug: "tidewater", role: "member" };
    const refresh = vi.fn(async () => me([fernway, tidewater]));
    const resolve = async () => address({ member: true, workspace: tidewater });
    expect(await workspaceDecision(me([fernway]), "tidewater", "/w/tidewater", resolve, refresh)).toEqual({ kind: "member", workspaceId: "ws-tide" });
    expect(refresh).toHaveBeenCalledOnce();
  });
});
