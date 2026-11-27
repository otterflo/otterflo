import { describe, expect, it, vi } from "vitest";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import type { WorkspaceAddress } from "../api";
import { homeWorkspace } from "../last-workspace";
import { homeDecision, workspaceDecision } from "../routing";

const ID = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const HEX = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";

const acme: WorkspaceSummary = { id: "ws-acme", name: "Acme Software", slug: "acme", role: "owner" };
const harbor: WorkspaceSummary = { id: "ws-harbor", name: "Harbor Collective", slug: "harbor-collective", role: "member" };

const me = (workspaces: WorkspaceSummary[], activeWorkspaceId: string | null = null): Me => ({
  user: { id: "u1", name: "Alex Morgan", email: "alex@acme.example", image: null },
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
    expect(homeWorkspace(me([acme, harbor]), "ws-harbor")).toBe(harbor);
    expect(homeWorkspace(me([acme]), null)).toBe(acme);
    expect(homeWorkspace(me([acme]), "ws-gone")).toBe(acme);
    // Several and none remembered: the picker (W90), even with a session's active workspace.
    expect(homeWorkspace(me([acme, harbor], "ws-harbor"), null)).toBeNull();
  });

  it("sends / and old links to the same page in that workspace", () => {
    expect(homeDecision(me([acme, harbor]), "/", "", "ws-harbor")).toEqual({ go: "/w/harbor-collective" });
    expect(homeDecision(me([acme]), "/", `?file=${ID}`, null)).toEqual({ go: `/w/acme/files/${HEX}` });
    expect(homeDecision(me([acme]), "/tasks/MKT-12", "", null)).toEqual({ go: "/w/acme/tasks/MKT-12" });
    expect(homeDecision(me([acme]), `/chats/${ID}`, "", null)).toEqual({ go: `/w/acme/chats/${HEX}` });
    expect(homeDecision(me([acme]), "/settings/members", "", null)).toEqual({ go: "/w/acme/settings/members" });
  });

  it("asks which workspace when none is known, keeping the page for after", () => {
    expect(homeDecision(me([acme, harbor]), "/", "", null)).toEqual({ pick: "" });
    expect(homeDecision(me([acme, harbor]), "/tasks/MKT-12", "?x=1", null)).toEqual({ pick: "/tasks/MKT-12?x=1" });
  });

  it("leaves paths that never were workspace pages", () => {
    expect(homeDecision(me([acme]), "/nowhere", "", null)).toBeNull();
  });
});

describe("/w/{slug}", () => {
  const never = () => Promise.reject(new Error("not asked"));

  it("opens a workspace the person is in without asking the API", async () => {
    const resolve = vi.fn(never);
    expect(await workspaceDecision(me([acme, harbor]), "harbor-collective", "/w/harbor-collective/inbox", resolve, never)).toEqual({
      kind: "member",
      workspaceId: "ws-harbor",
    });
    expect(resolve).not.toHaveBeenCalled();
  });

  it("puts capitals right", async () => {
    expect(await workspaceDecision(me([acme]), "Acme", "/w/Acme/tasks/MKT-1?view=list", never, never)).toEqual({
      go: "/w/acme/tasks/MKT-1?view=list",
    });
  });

  it("follows an old slug to the current one, page and query kept", async () => {
    const resolve = async () => address({ slug: "acme", currentSlug: "acme-hq", member: true, workspace: { ...acme, slug: "acme-hq" } });
    expect(await workspaceDecision(me([{ ...acme, slug: "acme-hq" }]), "acme", `/w/acme/chats/${HEX}?a=1`, resolve, never)).toEqual({
      go: `/w/acme-hq/chats/${HEX}?a=1`,
    });
  });

  it("shows W89 to someone outside, with only the address", async () => {
    const outside = address({ joinRequest: null });
    expect(await workspaceDecision(me([acme]), "tidewater", "/w/tidewater/chats/q4", async () => outside, never)).toEqual({
      kind: "outsider",
      address: outside,
    });
  });

  it("shows W89c where no workspace is", async () => {
    expect(await workspaceDecision(me([acme]), "fernwey", "/w/fernwey", async () => null, never)).toEqual({ kind: "missing", slug: "fernwey" });
  });

  it("opens a workspace joined since `me` was read", async () => {
    const tidewater: WorkspaceSummary = { id: "ws-tide", name: "Tidewater Studio", slug: "tidewater", role: "member" };
    const refresh = vi.fn(async () => me([acme, tidewater]));
    const resolve = async () => address({ member: true, workspace: tidewater });
    expect(await workspaceDecision(me([acme]), "tidewater", "/w/tidewater", resolve, refresh)).toEqual({ kind: "member", workspaceId: "ws-tide" });
    expect(refresh).toHaveBeenCalledOnce();
  });
});
